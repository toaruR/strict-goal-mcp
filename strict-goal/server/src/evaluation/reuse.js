import { evaluationFeatures } from '../policy/session_policy.js';

export function reuseCandidates(session) {
  const previous = session.last_evaluation;
  const proof = session.verified_reuse;
  if (!evaluationFeatures(session.evaluation_policy).reuse || !proof || !Array.isArray(proof.changed_keys)
    || proof.to_digest !== session.upstream?.artifact_digest
    || previous?.artifact_digest !== session.current_artifact?.digest
    || (previous?.context_snapshot?.rubric_digest && previous.context_snapshot.rubric_digest !== session.rubric_digest)) return [];

  const provenIds = new Set(proof.criterion_ids);
  return (previous?.scores ?? []).filter((score) => score.passed && score.context_key
    && provenIds.has(score.criterion_id) && score.evidence?.some((item) => item.kind === 'locator'));
}
