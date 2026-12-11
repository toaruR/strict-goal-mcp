import { reuseCandidates } from '../evaluation/reuse.js';
import { evaluationFeatures } from '../policy/session_policy.js';

const TERMINAL_STATES = new Set(['FINAL', 'FINAL_WITH_RELAXATION', 'ABORTED']);

// next_action.input_skeleton は「次の呼び出しをそのまま埋めれば通る形」を返す。
// 空 {} だとモデルが根拠（evidence）の形をサーバソースや tests/ から逆引きし始め、
// 1採点あたり数回の E_VALIDATION 往復と数万トークンを浪費する（2026-09-18 ベンチ実測）。
const EVIDENCE_SKELETON = {
  locator: {
    kind: 'locator',
    locator: '<section id, e.g. "§2.3" or heading text>',
    excerpt: '<>=20 chars copied verbatim from the committed artifact>',
  },
  command: {
    kind: 'command',
    command: '<shell command that was actually run>',
    exit_code: 0,
    output_excerpt: '<stdout/stderr excerpt, <=8000 chars>',
    output_sha256: '<sha256 hex of the full output>',
    target_digest: '<artifact_digest returned by artifact_commit (required in implement)>',
  },
  upstream: {
    kind: 'upstream',
    upstream_locator: '<location in the pinned upstream artifact>',
    excerpt: '<>=20 chars copied verbatim from the upstream artifact>',
  },
};

export function scoreSubmitSkeleton(sessionId, round, artifactDigest, rubric, session, candidateIds = []) {
  const features = evaluationFeatures(session?.evaluation_policy);
  let scoresSkeleton = [
    {
      criterion_id: '<every criterion id from rubric.criteria, one entry each>',
      score: '<integer 1-10>',
      rationale: '<>=40 chars: why this score, tied to the evidence>',
      weakness: '<>=10 chars concrete shortcoming; "none" only when score is 10>',
      evidence: [EVIDENCE_SKELETON.locator],
    },
  ];

  if (rubric && Array.isArray(rubric.criteria) && rubric.criteria.length > 0) {
    scoresSkeleton = rubric.criteria.map((c) => {
      const isAuto = c.verification === 'auto';
      return {
        criterion_id: c.id,
        score: '<integer 1-10>',
        rationale: '<>=40 chars: why this score, tied to the evidence>',
        weakness: '<>=10 chars concrete shortcoming; "none" only when score is 10>',
        evidence: isAuto
          ? [EVIDENCE_SKELETON.command, EVIDENCE_SKELETON.locator]
          : [EVIDENCE_SKELETON.locator],
      };
    });
  }

  const notes = [
    'verification:"auto" criteria need at least one kind:"command" evidence',
    features.verdict === 'v2' ? 'fileset sessions: locator excerpts must match the committed manifest JSON verbatim'
      : 'fileset sessions: locator excerpt can match either source file contents or the manifest JSON',
    'do not read the server source to discover formats; this skeleton is authoritative',
  ];
  if (features.reuse) notes.push('Give known dependencies per criterion using dependency_declaration; omit the declaration when they are unknown.');
  if (candidateIds.length) notes.push('If all current context digests still match, move selected reuse_candidate_ids from scores to reuse_criterion_ids; submit at least one fresh score.');

  return {
    session_id: sessionId ?? '<session_id>',
    submission_id: '<unique 8-64 chars [A-Za-z0-9._-]>',
    expected_round: round ?? 1,
    artifact_digest: artifactDigest ?? '<sha256:... returned by artifact_commit>',
    scores: scoresSkeleton,
    ...(candidateIds.length ? { reuse_criterion_ids: [] } : {}),
    ...(features.verdict === 'v2' || features.reuse ? { evaluation_context: { snapshot: {
      artifact_digest: artifactDigest,
      rubric_digest: session.rubric_digest,
      scope_digest: '<SHA-256 of the current scope>',
      environment_digest: '<SHA-256 of the current verification environment>',
      test_selection_digest: '<SHA-256 of the current test selection>',
    } } } : {}),
    ...(features.reuse ? { dependency_declaration_shape: {
      artifact_paths: [], upstream_contract_ids: [], scope_ids: [], rubric_clause_ids: [], evidence_kinds: [], verification_env_keys: [],
    } } : {}),
    evidence_kinds: EVIDENCE_SKELETON,
    notes,
  };
}

export function artifactCommitSkeleton(sessionId, round, requiredAddress, budgetBytes, designVerification) {
  return {
    ...(budgetBytes ? { artifact_budget_bytes: budgetBytes, note: 'advisory size target, not a limit: never cut content a criterion requires to stay under it; trim only out-of-scope sections and duplication' } : {}),
    session_id: sessionId ?? '<session_id>',
    submission_id: '<unique 8-128 chars>',
    expected_round: round ?? 1,
    change_note: '<>=20 chars: what changed and why>',
    addresses: requiredAddress ? [requiredAddress, '<other must_fix criterion ids>'] : ['<criterion ids this commit addresses>'],
    one_of: {
      source_path: '<path under the workspace root, e.g. "specification.md" (preferred for files on disk)>',
      content: '<full artifact text, only when it is not on disk>',
      files: '<implement/fileset only: files[] + manifest_command + manifest_output_sha256 + test_inventory>',
    },
    ...(designVerification === 'tlc' ? { tlc: { model_path: '<workspace .tla path>', config_path: '<workspace .cfg path>' } } : {}),
  };
}

function defaultNextAction(state, ctx = {}) {
  const { sessionId, round, artifactDigest, requiredAddress, budgetBytes, rubric, scoringSession } = ctx;
  if (state && TERMINAL_STATES.has(state)) {
    return { tool: 'audit_export', input_skeleton: { session_id: sessionId ?? '<session_id>', scope: 'session' } };
  }
  if (state === 'SCORING') {
    const candidateIds = scoringSession ? reuseCandidates(scoringSession).map((score) => score.criterion_id) : [];
    return {
      tool: 'score_submit',
      input_skeleton: scoreSubmitSkeleton(sessionId, round, artifactDigest, rubric, scoringSession, candidateIds),
      ...(candidateIds.length ? { reuse_candidate_ids: candidateIds } : {}),
    };
  }
  if (state === 'DRAFTING') {
    return { tool: 'artifact_commit', input_skeleton: artifactCommitSkeleton(sessionId, round, requiredAddress, budgetBytes, scoringSession?.design_verification) };
  }
  if (state === 'STALLED') {
    return { tool: 'escalate', input_skeleton: {
      session_id: sessionId ?? '<session_id>', submission_id: '<fresh_submission_id>',
      action: 'request_human', note: '<stalled reason and decision requested, at least 40 characters>',
    } };
  }
  if (state === 'ESCALATED') {
    return { tool: 'escalate', input_skeleton: { session_id: sessionId ?? '<session_id>', action: '<resolve|request_human|rebase|kickback|reopen>' } };
  }
  return { tool: 'loop_state', input_skeleton: { session_id: sessionId ?? null } };
}

export function buildEnvelope({
  ok,
  sessionId,
  state,
  round,
  rubricVersion,
  persistence = 'durable',
  warnings = [],
  nextAction,
  loopMode,
  designVerification,
  chainId,
  upstream,
  error,
  resumed,
  label,
  task,
  rubric,
  mustFix,
  history,
  lastScores,
  currentArtifact,
  upstreamArtifact,
  chain,
  artifact,
  verdict,
  verdictReason,
  evaluation,
  stall,
  classification,
  diff,
  finalReachable,
  relaxationCount,
  escalation,
  reopened,
  exportInfo,
  skillState,
  warningHints,
  scoringSession,
  evaluationPolicy,
} = {}) {
  const envelope = {
    resultType: 'complete',
    ok,
    session_id: sessionId,
    state,
    round,
    rubric_version: rubricVersion,
    persistence,
    next_action: nextAction ?? defaultNextAction(state, {
      sessionId,
      round,
      artifactDigest: artifact?.digest ?? currentArtifact?.digest ?? scoringSession?.current_artifact?.digest,
      requiredAddress: Array.isArray(mustFix) && mustFix.length > 0 ? mustFix[0]?.criterion_id : undefined,
      budgetBytes: rubric?.policy?.artifact_budget_bytes,
      rubric,
      scoringSession,
    }),
    warnings,
  };
  if (loopMode !== undefined) envelope.loop_mode = loopMode;
  if (designVerification !== undefined) envelope.design_verification = designVerification;
  if (chainId !== undefined) envelope.chain_id = chainId;
  if (upstream !== undefined) envelope.upstream = upstream;
  if (error !== undefined) envelope.error = error;
  if (resumed !== undefined) envelope.resumed = resumed;
  if (label !== undefined) envelope.label = label;
  if (task !== undefined) envelope.task = task;
  if (rubric !== undefined) envelope.rubric = rubric;
  if (mustFix !== undefined) envelope.must_fix = mustFix;
  if (history !== undefined) envelope.history = history;
  if (lastScores !== undefined) envelope.last_scores = lastScores;
  if (currentArtifact !== undefined) envelope.current_artifact = currentArtifact;
  if (upstreamArtifact !== undefined) envelope.upstream_artifact = upstreamArtifact;
  if (chain !== undefined) envelope.chain = chain;
  if (artifact !== undefined) envelope.artifact = artifact;
  if (verdict !== undefined) envelope.verdict = verdict;
  if (verdictReason !== undefined) envelope.verdict_reason = verdictReason;
  if (evaluation !== undefined) envelope.evaluation = evaluation;
  if (stall !== undefined) envelope.stall = stall;
  if (classification !== undefined) envelope.classification = classification;
  if (diff !== undefined) envelope.diff = diff;
  if (finalReachable !== undefined) envelope.final_reachable = finalReachable;
  if (relaxationCount !== undefined) envelope.relaxation_count = relaxationCount;
  if (escalation !== undefined) envelope.escalation = escalation;
  if (reopened !== undefined) envelope.reopened = reopened;
  if (exportInfo !== undefined) envelope.export = exportInfo;
  if (skillState !== undefined) envelope.skill_state = skillState;
  if (evaluationPolicy !== undefined) {
    envelope.evaluation_policy = { ...evaluationPolicy, features: evaluationFeatures(evaluationPolicy) };
  }
  if (warningHints !== undefined && Object.keys(warningHints).length > 0) envelope.warning_hints = warningHints;
  return envelope;
}

export function buildErrorEnvelope({ sessionId, state, error, warnings = [] } = {}) {
  return buildEnvelope({ ok: false, sessionId, state, warnings, error });
}

export { TERMINAL_STATES };
