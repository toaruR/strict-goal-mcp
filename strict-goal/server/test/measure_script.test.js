import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const script = 'scripts/measure-rubric-effect.sh';
const shellFlags = ['--noprofile', '--norc'];
const header = 'group\tdocument_bytes\theading_count\tout_of_scope_sections\trounds';

function findBash() {
  assert.ok(existsSync(path.join(repoRoot, script)));
  const windows = process.platform === 'win32';
  const gitBash = windows && process.env.ProgramFiles
    ? path.join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe')
    : null;
  const candidates = gitBash && existsSync(gitBash) ? [gitBash, 'bash'] : ['bash'];
  const failures = [];
  for (const executable of candidates) {
    const probe = spawnSync(executable, [...shellFlags, '-c', 'test -f scripts/measure-rubric-effect.sh && pwd -P'], {
      cwd: repoRoot, windowsHide: true,
    });
    const directory = probe.stdout?.toString('utf8').replace(/\r?\n$/, '');
    if (probe.status === 0 && directory?.startsWith('/')) return { executable, directory };

    // Windows の WSL ランチャーはエラーを UTF-16 で返すことがある。
    const output = probe.stderr?.length ? probe.stderr : probe.stdout;
    const diagnostic = output?.toString(output.includes(0) ? 'utf16le' : 'utf8');
    const reason = probe.error?.code ?? diagnostic?.match(/Bash\/[A-Z_]+/)?.[0] ?? `exit ${probe.status}`;
    failures.push(`${executable}: ${reason}`);
  }
  return { failure: `リポジトリを参照できる Bash を起動できない (${failures.join(', ')})` };
}

const bash = findBash();

function requireBash(t) {
  if (bash.executable) return true;
  if (process.platform !== 'win32') assert.fail(bash.failure);
  t.skip(bash.failure);
  return false;
}

function runScript(scriptPath, args, cwd) {
  const result = spawnSync(bash.executable, [...shellFlags, scriptPath, ...args], {
    cwd, encoding: 'utf8', windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || `Bash terminated with ${result.signal ?? result.status}`);
  return result.stdout.trimEnd().split(/\r?\n/);
}

function temporaryDirectory(t) {
  const root = realpathSync(tmpdir());
  const directory = mkdtempSync(path.join(root, 'strict-goal measure-'));
  t.after(() => {
    assert.equal(path.dirname(realpathSync(directory)), root);
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

test('measure-rubric-effect.sh --dry-run が5列のヘッダだけを出力する', (t) => {
  if (!requireBash(t)) return;
  assert.deepEqual(runScript(script, ['--dry-run'], repoRoot), [header]);
});

test('.benchmark が存在しない一時ディレクトリから実行してもヘッダだけを出力する', (t) => {
  if (!requireBash(t)) return;
  const directory = temporaryDirectory(t);
  const absoluteScript = `${bash.directory.replace(/\/$/, '')}/${script}`;
  assert.deepEqual(runScript(absoluteScript, ['--dry-run'], directory), [header]);
});

test('ベンチマークの成果物から5列の集計行を出力する', (t) => {
  if (!requireBash(t)) return;
  const directory = temporaryDirectory(t);
  const fixtureScript = path.join(directory, script);
  mkdirSync(path.dirname(fixtureScript));
  copyFileSync(path.join(repoRoot, script), fixtureScript);

  const trials = path.join(directory, '.benchmark', 'runs', 'fixture', 'trials');
  mkdirSync(trials, { recursive: true });
  const document = ['# 配布手順', 'テスト用本文'.repeat(20), '## 動作確認', '```md', '## CI に渡す例', '```', ''].join('\n');
  writeFileSync(path.join(trials, `specification_fixture_${'0'.repeat(26)}.md`), document, 'utf8');

  const row = ['fixture', Buffer.byteLength(document), 2, 1, 1].join('\t');
  assert.deepEqual(runScript(script, ['配布,CI'], directory), [header, row]);
});
