import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ARTIFACT_MAX_BYTES } from '../config/defaults.js';
import { workspaceRootFromDataDir } from '../paths/workspace_root.js';
import { writeAtomic } from '../store/atomic.js';
import { computeContentDigest, readArtifactContent } from './store.js';

const MODEL_NAME = /^[A-Za-z][A-Za-z0-9_]*\.tla$/;
const CONFIG_NAME = 'check.cfg';

function submissionError(message, field, detail = {}) {
  throw Object.assign(new Error(message), { code: 'E_VALIDATION', detail: { path: field, ...detail } });
}

function hashBytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function workspaceFile(root, submittedPath, field) {
  let resolved;
  try {
    resolved = fs.realpathSync(path.resolve(root, submittedPath));
  } catch {
    submissionError('TLC input file does not exist or is unreadable', field, { reason: 'tlc_file_unreadable' });
  }
  const relative = path.relative(root, resolved);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    submissionError('TLC input files must be inside the workspace', field, { reason: 'outside_workspace' });
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile() || stat.size === 0 || stat.size > ARTIFACT_MAX_BYTES) {
    submissionError(`TLC input must be a nonempty regular file of at most ${ARTIFACT_MAX_BYTES} bytes`, field);
  }
  const contents = fs.readFileSync(resolved);
  if (contents.length === 0 || contents.length > ARTIFACT_MAX_BYTES) {
    submissionError(`TLC input must be between 1 and ${ARTIFACT_MAX_BYTES} bytes`, field);
  }
  return { contents, sha256: hashBytes(contents), source_path: relative.split(path.sep).join('/') };
}

export function verifyTlcSubmission(dataDir, submission, runTlc) {
  if (!submission) submissionError('TLC design requires model_path and config_path', '$.tlc', { reason: 'tlc_required' });
  const modelName = path.basename(submission.model_path);
  if (!MODEL_NAME.test(modelName)) {
    submissionError('The .tla filename must be a TLA+ module name followed by .tla', '$.tlc.model_path');
  }
  if (!submission.config_path.endsWith('.cfg')) {
    submissionError('The TLC configuration must have a .cfg extension', '$.tlc.config_path');
  }
  const workspaceRoot = workspaceRootFromDataDir(dataDir);
  const root = fs.realpathSync(workspaceRoot);
  const model = { ...workspaceFile(root, path.resolve(workspaceRoot, submission.model_path), '$.tlc.model_path'), name: modelName };
  const config = { ...workspaceFile(root, path.resolve(workspaceRoot, submission.config_path), '$.tlc.config_path'), name: CONFIG_NAME };
  const result = runTlc({ modelName, model: model.contents, config: config.contents, reportTransitions: true });
  if (result.status !== 'passed' || !Number.isSafeInteger(result.distinct_states) || result.distinct_states <= 0) {
    submissionError('Server-side TLC verification did not pass', '$.tlc', { reason: `tlc_${result.status}`, ...result });
  }
  if (!result.transitions?.markdown) {
    submissionError('Server-side TLC did not produce a Markdown transition report', '$.tlc', { reason: 'tlc_transition_report_required' });
  }
  return { model, config, distinct_states: result.distinct_states, transitions: result.transitions };
}

function binding({ model, config, distinct_states: distinctStates, markdown_checked: markdownChecked }) {
  const markdownStatus = markdownChecked ? ' markdown_checked=true' : '';
  return `<!-- strict-goal-tlc ${model.name} sha256:${model.sha256} ${config.name} sha256:${config.sha256} passed distinct_states=${distinctStates}${markdownStatus} -->\n`;
}

export function bindTlcToMarkdown(markdown, verified) {
  return `${markdown}\n\n${binding({ ...verified, markdown_checked: true })}`;
}

function snapshotPath(digest, name) {
  return `artifacts/tlc/${digest.replace('sha256:', 'sha256-')}/${name}`;
}

export function saveTlcSubmission(sDir, digest, verified) {
  const saved = { status: 'passed', distinct_states: verified.distinct_states, markdown_checked: true };
  for (const key of ['model', 'config']) {
    const { name, source_path, sha256, contents } = verified[key];
    const storedPath = snapshotPath(digest, name);
    const absolute = path.join(sDir, storedPath);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    writeAtomic(absolute, contents);
    saved[key] = { name, source_path, sha256, path: storedPath };
  }
  return saved;
}

export function hasVerifiedTlcArtifact(sDir, artifact, markdown) {
  const receipt = artifact?.tlc;
  if (receipt?.status !== 'passed' || !Number.isSafeInteger(receipt.distinct_states) || receipt.distinct_states <= 0
      || !MODEL_NAME.test(receipt.model?.name ?? '') || receipt.config?.name !== CONFIG_NAME
      || !/^sha256:[a-f0-9]{64}$/.test(artifact.digest)) return false;

  try {
    const content = markdown ?? readArtifactContent(sDir, artifact.digest, 'markdown');
    return computeContentDigest(content) === artifact.digest && content.endsWith(binding(receipt))
      && [receipt.model, receipt.config].every(({ name, sha256 }) =>
        hashBytes(fs.readFileSync(path.join(sDir, snapshotPath(artifact.digest, name)))) === sha256);
  } catch {
    return false;
  }
}
