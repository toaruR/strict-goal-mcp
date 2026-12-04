export const V1_POLICY = Object.freeze({ schema_version: 1, policy_version: 'v1', stage: 'v1' });

const stageDefaults = new Map([
  ['v1', { verdict: 'v1', record: false, reuse: false }],
  ['observe-only', { verdict: 'v1', record: true, reuse: false }],
  ['dual-read', { verdict: 'warn', record: true, reuse: false }],
  ['enforce-new-session', { verdict: 'v2', record: true, reuse: true }],
  ['default-on', { verdict: 'v2', record: true, reuse: true }],
]);

function invalidPolicy(message) {
  const error = new Error(message);
  error.code = 'E_SESSION_POLICY_INVALID';
  throw error;
}

function configuredFeatures(env = process.env) {
  const overrides = {};
  if (env.STRICT_GOAL_EVALUATION_VERDICT !== undefined) overrides.verdict = env.STRICT_GOAL_EVALUATION_VERDICT;
  for (const [feature, name] of [['record', 'STRICT_GOAL_EVALUATION_RECORD'], ['reuse', 'STRICT_GOAL_EVALUATION_REUSE']]) {
    if (env[name] === undefined) continue;
    if (env[name] !== '0' && env[name] !== '1') invalidPolicy(`${name} must be 0 or 1`);
    overrides[feature] = env[name] === '1';
  }
  return overrides;
}

export function pinSessionPolicy(stage = process.env.STRICT_GOAL_ROUND_REDUCTION_STAGE ?? 'dual-read', overrides = configuredFeatures()) {
  const defaults = stageDefaults.get(stage);
  if (!defaults) invalidPolicy('unknown round reduction policy stage');
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)
    || Object.keys(overrides).some((key) => !Object.hasOwn(defaults, key))) {
    invalidPolicy('invalid evaluation feature overrides');
  }
  const features = { ...defaults, ...overrides };
  if (!['v1', 'warn', 'v2'].includes(features.verdict) || typeof features.record !== 'boolean' || typeof features.reuse !== 'boolean') {
    invalidPolicy('evaluation features require verdict v1, warn, or v2, and boolean record and reuse');
  }
  const v2 = features.verdict !== 'v1' || features.record || features.reuse;
  return { schema_version: v2 ? 2 : 1, policy_version: v2 ? 'v2' : 'v1', stage, features };
}

export function evaluationFeatures(policy = V1_POLICY) {
  return policy.features ?? stageDefaults.get(policy.stage);
}

export function enforceV2(policy) {
  return evaluationFeatures(policy).verdict === 'v2';
}
