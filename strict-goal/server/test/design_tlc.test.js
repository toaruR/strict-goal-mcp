import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { handleToolsCall } from '../src/mcp/tools_call.js';
import { sessionDir } from '../src/store/session_store.js';
import { buildTransitionReport } from '../src/tlc/transitions.js';
import { artifactCommit } from '../src/tools/artifact_commit.js';

const MODEL = `---- MODULE Toggle ----
EXTENDS Naturals
VARIABLE x
Init == x = 0
Next == x' = IF x = 0 THEN 1 ELSE 0
Bounded == x \\in 0..1
NeverOne == x = 0
====
`;
const CFG = 'INIT Init\nNEXT Next\nINVARIANT Bounded\n';
const TEMPORAL_CFG = 'SPECIFICATION Spec\nINVARIANT Bounded\nPROPERTY Flips\nPROPERTY Reaches0\nPROPERTY Reaches1\n';
const TEMPORAL_MODEL = MODEL.replace('====', `Spec == Init /\\ [][Next]_x /\\ WF_x(Next)
Flips == [][x' = 1 - x]_x
Reaches0 == []<>(x = 0)
Reaches1 == []<>(x = 1)
====`);
const DOT = `strict digraph DiskGraph {
subgraph cluster_graph {
1 [label="x = 0",style = filled]
2 [label="x = 1"];
1 -> 2 [label="",color="black",fontcolor="black"];
2 -> 1 [label="",color="black",fontcolor="black"];
}
}
`;
const TRANSITIONS = buildTransitionReport(DOT, 2, MODEL, CFG);
const TEMPORAL_TRANSITIONS = buildTransitionReport(DOT, 2, TEMPORAL_MODEL, TEMPORAL_CFG);
const DOCUMENT = '# Design\nThe toggle alternates between zero and one.\n';
const tlcDocument = (transitions = TRANSITIONS, explanation = '') => `${DOCUMENT}\n${explanation}\n${transitions.markdown}\n`;
const RUBRIC = {
  criteria: [{
    id: 'requirements', statement: 'The design describes the requested requirements.',
    weight: 1, verification: 'manual', anchors: { 1: 'Missing', 5: 'Partial', 9: 'Complete' },
  }],
};
const TLC_FILES = { model_path: 'Toggle.tla', config_path: 'Toggle.cfg' };
const pass = () => ({ status: 'passed', distinct_states: 2, transitions: TRANSITIONS });

function setup(t, { designVerification = 'tlc' } = {}) {
  const temp = path.resolve(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(temp, 'strict-goal-design-tlc-test-'));
  t.after(() => {
    if (path.dirname(path.resolve(dir)) === temp) fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.writeFileSync(path.join(dir, TLC_FILES.model_path), MODEL);
  fs.writeFileSync(path.join(dir, TLC_FILES.config_path), CFG);
  const persistence = { mode: 'durable', dir, roundReductionStage: 'v1', roundReductionFeatures: {} };
  const call = (name, args) => handleToolsCall({
    name, arguments: { ...(name === 'loop_state' ? {} : { submission_id: randomUUID() }), ...args },
  }, { persistence }).structuredContent;
  const opened = call('loop_open', {
    mode: 'create', loop_mode: 'design', task: 'Specify the states and behavior of a toggle.', rubric: RUBRIC,
    ...(designVerification ? { design_verification: designVerification } : {}),
  });
  assert.equal(opened.state, 'DRAFTING');
  const session_id = opened.session_id;
  const sDir = sessionDir(dir, session_id);
  const callSession = (name, args) => call(name, { session_id, ...args });
  const commitArgs = { expected_round: 1, change_note: 'Specify the initial toggle behavior.', content: designVerification ? tlcDocument() : DOCUMENT };
  const submit = (tlc, runTlc = pass, overrides = {}) => artifactCommit({
    input: { ...commitArgs, session_id, submission_id: randomUUID(), ...(tlc ? { tlc } : {}), ...overrides }, persistence, runTlc,
  });
  const score = (digest, { round = 1, rating = 9, excerpt = 'The toggle alternates between zero and one.' } = {}) => callSession('score_submit', {
    expected_round: round, artifact_digest: digest, scores: [{
      criterion_id: 'requirements', score: rating,
      rationale: 'The two states and the expected transition are described explicitly.',
      weakness: 'Timing remains outside this model.',
      evidence: [{ kind: 'locator', locator: 'Design', excerpt }],
    }],
  });
  return { dir, sDir, opened, callSession, commitArgs, submit, score };
}

test('TLC design rejects omitted files and unsuccessful checks without committing', (t) => {
  const { opened, callSession, submit } = setup(t);
  assert.deepEqual(Object.keys(opened.next_action.input_skeleton.tlc), ['model_path', 'config_path']);
  const resumed = callSession('loop_open', { mode: 'resume' });
  assert.equal(resumed.design_verification, 'tlc');
  assert.equal(callSession('loop_open', { mode: 'resume', design_verification: 'tlc' }).error.code, 'E_VALIDATION');

  assert.throws(() => submit(undefined), { code: 'E_VALIDATION', detail: { path: '$.tlc', reason: 'tlc_required' } });
  for (const status of ['unavailable', 'counterexample', 'error']) {
    assert.throws(() => submit(TLC_FILES, () => ({ status })), { code: 'E_VALIDATION', message: /verification did not pass/ });
  }
  const draft = callSession('loop_state', { include: ['artifact_head'] });
  assert.equal(draft.state, 'DRAFTING');
  assert.equal(draft.current_artifact, undefined);

  const requested = callSession('escalate', {
    action: 'request_human', approval_channel: 'chat', note: 'Ask whether to finalize the design before any model is accepted.',
  });
  const accepted = callSession('escalate', {
    action: 'resolve', resolution: 'accept_as_is', escalation_id: requested.escalation.escalation_id,
    human_reply: 'Accept as is.', note: 'A reply cannot waive the required model verification.',
  });
  assert.equal(accepted.error.code, 'E_RESOLUTION_NOT_APPLICABLE');
});

test('TLC design scores the verified snapshots and checks both files before FINAL', (t) => {
  const { dir, sDir, callSession, submit, score } = setup(t);
  const { artifact } = submit(TLC_FILES, (inputs) => {
    assert.equal(inputs.modelName, 'Toggle.tla');
    assert.equal(inputs.model.toString(), MODEL);
    assert.equal(inputs.config.toString(), CFG);
    return pass();
  });
  assert.equal(artifact.tlc.distinct_states, 2);
  assert.equal(artifact.tlc.markdown_checked, true);
  assert.match(fs.readFileSync(artifact.stored_path, 'utf8'), new RegExp(artifact.tlc.config.sha256));
  const storedConfig = path.join(sDir, artifact.tlc.config.path);
  fs.writeFileSync(storedConfig, 'INVARIANT NeverOne\n');
  assert.equal(score(artifact.digest).error.code, 'E_EVIDENCE_TARGET');

  fs.writeFileSync(storedConfig, CFG);
  fs.writeFileSync(path.join(dir, TLC_FILES.config_path), 'INVARIANT NeverOne\n');
  assert.equal(score(artifact.digest).verdict, 'FINAL');
  const head = callSession('loop_state', { include: ['artifact_head'] }).current_artifact;
  assert.deepEqual(head.tlc, artifact.tlc);
});

test('TLC success cannot advance a design with a missing, edited, hidden or duplicate transition table', (t) => {
  const { callSession, submit, score } = setup(t);
  const variants = [
    [DOCUMENT, 'tlc_markdown_transitions'],
    [tlcDocument().replace('| x = 0 | x = 1 |', '| x = 0 | x = 2 |'), 'tlc_markdown_transitions'],
    [`${DOCUMENT}\n\`\`\`md\n${TRANSITIONS.markdown}\n\`\`\``, 'tlc_markdown_transitions'],
    [tlcDocument(TRANSITIONS, '| 遷移前 | 遷移後 |\n| --- | --- |\n| 0 | 0 |'), 'tlc_markdown_duplicate_table', 4],
  ];
  for (const [content, reason, line] of variants) {
    assert.throws(() => submit(TLC_FILES, pass, { content }), {
      code: 'E_VALIDATION', detail: { path: '$.content', reason, ...(line ? { line } : {}) },
    });
  }
  const draft = callSession('loop_state', { include: ['artifact_head'] });
  assert.equal(draft.state, 'DRAFTING');
  assert.equal(draft.current_artifact, undefined);
  const { artifact } = submit(TLC_FILES);
  assert.equal(score(artifact.digest).verdict, 'FINAL');
});

test('the prose check distinguishes all steps from explicitly state-changing steps', (t) => {
  const { submit, score } = setup(t);
  const temporal = () => ({ ...pass(), transitions: TEMPORAL_TRANSITIONS });
  for (const line of [
    "| 反転 | Flips | 全ステップで `x' = 1 - x` |",
    'Every step flips x.',
    'スタッタリングを禁止する。',
    '全ステップで反転する。停止するとは限らない。',
    'It is incorrect to say every temporal step flips x, but all steps change state.',
  ]) {
    assert.throws(() => submit(TLC_FILES, temporal, { content: tlcDocument(TEMPORAL_TRANSITIONS, line) }), {
      code: 'E_VALIDATION', detail: { path: '$.content', reason: 'tlc_markdown_stuttering', line: 4 },
    });
  }
  const content = tlcDocument(TEMPORAL_TRANSITIONS, [
    '値が変化するステップでは反転する。全ステップで反転するとは限らない。',
    "`[Next]_x` also admits a temporal step whose state is unchanged (stuttering), so it is incorrect to say every temporal step flips `x`.",
  ].join('\n'));
  const { artifact } = submit(TLC_FILES, temporal, { content });
  assert.equal(score(artifact.digest).verdict, 'FINAL');
});

test('ordinary design can still finalize without TLC and rejects the attachment option', (t) => {
  const { opened, submit, score } = setup(t, { designVerification: false });
  assert.equal(opened.next_action.input_skeleton.tlc, undefined);
  assert.throws(() => submit(TLC_FILES), { code: 'E_VALIDATION' });
  const { artifact } = submit(undefined, () => assert.fail('ordinary design must not run TLC'));
  assert.equal(score(artifact.digest).verdict, 'FINAL');
});

test('actual TLC and MCP reject the observed all-steps wording for a bracketed specification', {
  skip: process.env.STRICT_GOAL_TEST_TLC !== '1',
}, (t) => {
  const { dir, callSession, commitArgs, score } = setup(t);
  fs.writeFileSync(path.join(dir, TLC_FILES.model_path), TEMPORAL_MODEL);
  fs.writeFileSync(path.join(dir, TLC_FILES.config_path), TEMPORAL_CFG);
  const submit = (sentence) => callSession('artifact_commit', {
    ...commitArgs, tlc: TLC_FILES, content: tlcDocument(TEMPORAL_TRANSITIONS, sentence),
  });
  const rejected = submit("| 反転 | Flips | 全ステップで `x' = 1 - x` |");
  assert.equal(rejected.error?.detail?.reason, 'tlc_markdown_stuttering', JSON.stringify(rejected));
  assert.equal(callSession('loop_state', { include: ['artifact_head'] }).state, 'DRAFTING');
  const accepted = submit("値が変わるステップでは `x' = 1 - x`。状態不変ステップを許す。");
  assert.equal(accepted.artifact?.tlc?.markdown_checked, true, JSON.stringify(accepted));
  assert.equal(score(accepted.artifact.digest).verdict, 'FINAL');
});

test('MCP server runs actual TLC, rejects a counterexample and finalizes the repaired submission', {
  skip: process.env.STRICT_GOAL_TEST_TLC !== '1',
}, (t) => {
  const { dir, callSession, commitArgs, score } = setup(t);
  const configPath = path.join(dir, TLC_FILES.config_path);
  fs.writeFileSync(configPath, CFG.replace('Bounded', 'NeverOne'));
  const submit = (round = 1) => callSession('artifact_commit', {
    ...commitArgs, tlc: TLC_FILES, expected_round: round, addresses: ['requirements'],
  });
  const rejected = submit();
  assert.equal(rejected.error?.detail?.status, 'counterexample', JSON.stringify(rejected));
  fs.writeFileSync(configPath, CFG);
  const accepted = submit();
  assert.equal(accepted.artifact?.tlc?.distinct_states, 2, JSON.stringify(accepted));
  const scored = score(accepted.artifact.digest, { rating: 8 });
  assert.equal(scored.verdict, 'ITERATING');
  assert.ok(scored.next_action.input_skeleton.tlc);

  fs.writeFileSync(configPath, CFG.replace('Bounded', 'NeverOne'));
  assert.equal(submit(2).error?.detail?.status, 'counterexample');
  fs.writeFileSync(configPath, CFG.replace('NEXT Next', 'NEXT  Next'));
  const revised = submit(2);
  assert.equal(revised.artifact?.tlc?.distinct_states, 2, JSON.stringify(revised));
  assert.notEqual(revised.artifact.digest, accepted.artifact.digest);
  assert.equal(score(revised.artifact.digest, { round: 2, excerpt: 'alternates between zero and one.' }).verdict, 'FINAL');
});
