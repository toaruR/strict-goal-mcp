# strict-goal

## Round-reduction rollout

The server selects a new session's evaluation policy with `STRICT_GOAL_ROUND_REDUCTION_STAGE`. Its default is `dual-read`, which keeps v1 verdicts, records v2 evaluation data, and reports v2 warnings. The supported stages are `v1`, `observe-only`, `dual-read`, `enforce-new-session`, and `default-on`. Select `default-on` explicitly to enforce v2. Restart the server after setting the environment variable.

Set `STRICT_GOAL_EVALUATION_VERDICT` (`v1`, `warn`, or `v2`), `STRICT_GOAL_EVALUATION_RECORD` (`0` or `1`), and `STRICT_GOAL_EVALUATION_REUSE` (`0` or `1`) to override the preset independently. Use `v1`, `1`, `1` for the v1 verdict with v2 records and verified reuse.

Existing sessions retain their start policy. Rollback to `v1` with all overrides unset stops new v2 sessions and their v2 writes; existing v2 sessions retain their policy and can continue writing v2 records. Preserve the additive ledger and evaluation snapshots. Removal of v1 requires a later separately approved change.

See [migration and operator guidance](../docs/guides/strict-goal-round-reduction-migration.md) for rollout, rollback, the A/B quality gate, and verification. No reduction is claimed without measured paired evidence; approval wait is not productive work.
