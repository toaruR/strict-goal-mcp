import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loopOpenCreate } from '../src/tools/loop_open_create.js';
import { loopState } from '../src/tools/loop_state.js';
import { handleToolsCall } from '../src/mcp/tools_call.js';

test('loop_state: projection: "skill_state" returns bounded triad (P, Sigma_t, O_t)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill_state_test_'));
  const persistence = { mode: 'durable', dir: tmpDir };

  const rubric = {
    criteria: [
      {
        id: 'acceptance_tests',
        statement: 'acceptance_tests criteria description for testing purposes',
        weight: 1,
        verification: 'manual',
        anchors: { 1: 'poor quality', 5: 'fair quality', 9: 'excellent quality' },
      },
    ],
  };

  const openRes = loopOpenCreate({
    input: {
      mode: 'create',
      submission_id: 'sub_test_0001',
      loop_mode: 'design',
      task: 'This is a test task with sufficient length for validation',
      rubric,
    },
    persistence,
  });

  assert.strictEqual(openRes.ok, true);
  const sessionId = openRes.session_id;

  // Standard projection (default)
  const standardRes = loopState({
    input: { session_id: sessionId },
    persistence,
  });
  assert.strictEqual(standardRes.ok, true);
  assert.strictEqual(standardRes.skill_state, undefined);

  // skill_state projection
  const skillStateRes = loopState({
    input: { session_id: sessionId, projection: 'skill_state' },
    persistence,
  });
  assert.strictEqual(skillStateRes.ok, true);
  assert.ok(skillStateRes.skill_state);

  const { immutable_spec, canonical_state, recent_observation } = skillStateRes.skill_state;
  assert.ok(immutable_spec);
  assert.ok(canonical_state);
  assert.ok(recent_observation);

  // Check allowed_tools for DRAFTING
  assert.ok(Array.isArray(immutable_spec.allowed_tools));
  assert.ok(immutable_spec.allowed_tools.includes('artifact_commit'));
  assert.ok(!immutable_spec.allowed_tools.includes('score_submit'));

  // Check canonical_state
  assert.strictEqual(canonical_state.session_id, sessionId);
  assert.strictEqual(canonical_state.round, 1);
  assert.strictEqual(canonical_state.state, 'DRAFTING');

  // Check character length bounded under 4,000 characters
  const jsonStr = JSON.stringify(skillStateRes);
  assert.ok(jsonStr.length < 4000, `Expected < 4000 chars, got ${jsonStr.length}`);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('default dual-read keeps criterion IDs actionable and ledger IDs separately visible', (t) => {
  const names = ['STRICT_GOAL_ROUND_REDUCTION_STAGE', 'STRICT_GOAL_EVALUATION_VERDICT', 'STRICT_GOAL_EVALUATION_RECORD', 'STRICT_GOAL_EVALUATION_REUSE'];
  const saved = names.map((name) => [name, process.env[name]]);
  for (const name of names) delete process.env[name];
  t.after(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const root = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(root, 'strict-goal-skill-state-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(dir)), root);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let submission = 0;
  const env = { persistence: { mode: 'durable', dir }, pluginRoot: path.resolve(import.meta.dirname, '../..') };
  const call = (name, args) => {
    const params = name === 'loop_state' ? args : { ...args, submission_id: `skill-state-${++submission}` };
    const result = handleToolsCall({ name, arguments: params }, env).structuredContent;
    assert.equal(result.ok, true, JSON.stringify(result));
    return result;
  };
  const baseCriterion = { id: 'retry', statement: 'The design specifies retry behavior after timeout.', weight: 1,
    verification: 'manual', anchors: { 1: 'unaddressed', 5: 'partial', 9: 'complete' } };
  const openInput = { mode: 'create', loop_mode: 'design', task: 'Document retry and timeout behavior for failed requests.',
    rubric: { criteria: [baseCriterion] } };
  const opened = call('loop_open', openInput);
  const session_id = opened.session_id;
  assert.equal(opened.evaluation_policy.stage, 'dual-read');
  assert.deepEqual(opened.evaluation_policy.features, { verdict: 'warn', record: true, reuse: false });

  const longerId = 'timeout-retry-recovery-requirement-for-disconnected-client';
  call('rubric_amend', { session_id, expected_round: 1,
    criteria: [baseCriterion, { ...baseCriterion, id: longerId, priority: 3 }],
    reason: 'Add a specific criterion for recovery when the client disconnects.' });
  const change_note = 'Document the expected behavior for retry and timeout.';
  const commit = (round, content, addresses) => call('artifact_commit', {
    session_id, expected_round: round, change_note, content, ...(addresses ? { addresses } : {}),
  });
  const grade = (round, artifact_digest, excerpt, values) => call('score_submit', {
    session_id, expected_round: round, artifact_digest,
    scores: [baseCriterion.id, longerId].map((criterion_id, index) => ({
      criterion_id, score: values[index], rationale: 'The stated behavior can be traced to the committed design text.',
      weakness: 'More examples would help explain the timing behavior.', evidence: [{ kind: 'locator', locator: 'body', excerpt }],
    })),
  });
  const firstContent = 'The design currently describes regular requests only.';
  const first = grade(1, commit(1, firstContent).artifact.digest, firstContent, [7, 8]);
  assert.equal(first.state, 'DRAFTING');
  assert.ok(first.warnings.includes('v2_context_required'));

  const project = () => call('loop_state', { session_id, include: [], projection: 'skill_state' }).skill_state;
  const { canonical_state, recent_observation } = project();
  assert.deepEqual(canonical_state.must_fix, [longerId, baseCriterion.id]);
  assert.deepEqual(recent_observation.details.must_fix, canonical_state.must_fix);
  assert.deepEqual(canonical_state.unresolved_issue_ids, ['ISS-score-retry', `ISS-score-${longerId}`]);

  const secondContent = 'The design now specifies the retry timeout and disconnected client recovery.';
  const second = grade(2, commit(2, secondContent, canonical_state.must_fix).artifact.digest, secondContent, [9, 9]);
  assert.equal(second.state, 'FINAL');
  const closed = project().canonical_state;
  assert.deepEqual(closed.must_fix, []);
  assert.deepEqual(closed.unresolved_issue_ids, []);
  assert.equal(closed.unresolved_count, 0);

  process.env.STRICT_GOAL_ROUND_REDUCTION_STAGE = 'v1';
  const v1 = call('loop_open', openInput);
  assert.equal(v1.evaluation_policy.stage, 'v1');
  assert.equal(call('loop_open', { mode: 'resume', session_id }).evaluation_policy.stage, 'dual-read');
  delete process.env.STRICT_GOAL_ROUND_REDUCTION_STAGE;
  assert.equal(call('loop_open', { mode: 'resume', session_id: v1.session_id }).evaluation_policy.stage, 'v1');
});
