---
name: strict-goal
description: Run strict-goal design, plan, or implement workflows with iterative fixes until the server returns a passing verdict. Use for strict-goal or "/strict-goal" requests, including Japanese mode names; handle STALLED and upstream kickback decisions through explicit chat approval.
---
<!-- knowledge-kit version=1.21.0 (自動調整済み: 移植先固有の書き換えあり) -->

## Principles

The server decides pass/fail, not you. Your job is to submit artifacts,
score them objectively with rigorous evidence, and resolve the must_fix items the server returns.
Never decide on your own that "this is good enough."
FINAL is a verdict only the server can issue; the model is forbidden from declaring FINAL itself.

- **Verifier Separation.** Never grade your own creation. Author models have inherent self-enhancement bias that causes single-round premature completion (especially in advanced models like Gemini). Always delegate evaluation, fault-finding, and scoring to the adversarial subagent `sg-verifier`. The verifier operates under zero-trust, relentlessly searches for edge-case omissions, strictly penalizes deficiencies, and enforces iterative refinement loops.

## Command Syntax & Mode Selection

Users can invoke either the full chain or a single targeted phase using English or Japanese keywords:

| Command Syntax | Target Phase | Behavior |
|---|---|---|
| `strict-goal design <instruction>`<br>`strict-goal 設計 <指示>` | `design` only | Creates specification document. Runs rubric iteration loop until server returns FINAL, then stops (does not advance to plan/implement). |
| `strict-goal design --preset design.harness <instruction>`<br>`strict-goal 設計 --preset design.harness <指示>` | `design.harness` only | Creates specification document for harnesses/protocols. Runs rubric iteration loop until server returns FINAL, then stops. |
| `strict-goal designtla <instruction>`<br>`/strict-goal designtla <instruction>` | `design` only | Saves a TLA+ specification (`.tla`) and TLC configuration (`.cfg`), and uses Markdown for rubric review. |
| `strict-goal plan <design_doc_path> [instruction]`<br>`strict-goal 計画 <設計書パス> [指示]` | `plan` only | Reads the given design document, generates task DAG & acceptance criteria (JSON), and iterates until server returns FINAL, then stops (does not advance to implement). If no upstream design session exists, immediately creates and finalizes a minimal design session referencing the document to satisfy server chain integrity. |
| `strict-goal implement <plan_doc_path> [instruction]`<br>`strict-goal 実装 <計画書パス> [指示]` | `implement` only | Reads the given plan. Before touching code, calls `loop_open` first (auto-resolving upstream plan from `.strict-goal/index.json`'s latest session where server returned FINAL) to enter DRAFTING, then implements code & tests, runs verification, and iterates until server returns FINAL. |
| `strict-goal <goal>`<br>`/strict-goal <goal>` | `design` → `plan` → `implement` | Default: Executes the entire sequential pipeline until the final implement phase's server returns FINAL. |

### TLA+ Design Alias (`designtla`)

- Resolve `designtla` before the full-chain default. Create the session with `loop_mode: "design"` and `design_verification: "tlc"`. Apply the usual rubric selection and optional `--preset design.harness` override. Stop at the end of the design phase.
- Include the formal-specification requirement in `task` so delegated workers and resumed sessions receive it. "Define the requested state transitions in TLA+. Save the `.tla` file as the authoritative state-transition specification and the `.cfg` file as its TLC configuration. Follow the `sg-designer` procedure for a TLC design session."
- Require the server to confirm `design_verification: "tlc"` on open or resume. Each `artifact_commit` includes `tlc.model_path` and `tlc.config_path` alongside the Markdown. If server verification cannot run, report the blocker and retain the draft for retry.
- Use `helper.js design-tlc-markdown <model.tla> <model.cfg>` to generate the Markdown transition block. Include it verbatim before submission and regenerate it after model or configuration changes. Use this block as the transition table and distinguish steps that change state from stuttering in the prose.
- On completion, report the Markdown path and digest, both TLA+ file paths, and the server's TLC result.

### LLM-Driven Rubric Scope Decision

When running `strict-goal design`, choose the `rubric_preset` for `loop_open` from the semantic responsibility boundary (scope) of the request, not from keyword matches:

- **Subset (general `design`, 8 criteria: scope_adherence, numeric_roundtrip, interface_completeness, etc.)**:
  - **Applies to**: ordinary software design such as a single class, algorithm, data structure, API endpoint, utility, or business logic.
  - **Basis**: the request concerns the logic or specification of an in-memory or local component and has none of the meta-requirements of autonomous agent infrastructure, such as anti-gaming, an autonomous execution-loop state machine, or externalized verdict ownership.
  - **How**: pass `rubric_preset: "design"` to `loop_open` (the default for general design).
- **Full set (harness `design.harness`, 18 criteria: packaging, self_hosting, anti_gaming, verdict_ownership, dependency_conformance, etc.)**:
  - **Applies to**: design of autonomous agent loops, MCP servers, FSM state machines, iterative verification harnesses, and protocol infrastructure.
  - **Basis**: the request requires meta-requirements of the agent infrastructure itself, such as distribution package specifications, third-party audit logs, self-application review procedures, or prevention of model score gaming.
  - **How**: pass `rubric_preset: "design.harness"` to `loop_open`.

### Pipeline Overview

| Task | loop_mode | Upstream | Output |
|---|---|---|---|
| Write a design document from requirements | design | none | Specification Markdown |
| Write an implementation plan from a finalized design | plan | design session handle & artifact digest | Task DAG (JSON) |
| Write code and tests from a finalized plan | implement | plan session handle & artifact digest | Fileset + Test Inventory |

If you don't know the upstream digest, call `loop_state` on the upstream session to get it.
For `implement`, if upstream session ID is omitted, auto-resolve it from the latest session in `.strict-goal/index.json` where server returns FINAL.
Never guess it (the server rejects a wrong guess with `E_UPSTREAM_DIGEST_MISMATCH`).

## When `spawn_agent` is available (Codex): state-only child transactions

Apply this section only if your runtime exposes the `spawn_agent` tool (Codex). Otherwise (e.g. Antigravity `invoke_subagent`), skip it. It covers delegation in every phase (including design verification):

1. Retrieve `loop_state({ session_id, projection: "skill_state", include: [] })` immediately before delegation. Extract only `response.skill_state`; do not forward the full envelope or full rubric/history.
2. Create a fresh child for each transaction with `spawn_agent` using Model Selection (Codex) below and `fork_turns="none"`. Use the runtime's exposed tool schema. Never omit `fork_turns` or replace it with a global `fork_context` setting. If this runtime cannot express a no-history spawn, report the incompatibility instead of silently inheriting history.
3. The message contains only `{ skill_state, transaction, paths, output_contract }`. Specify a single task, relevant workspace/artifact/helper.js paths, and a compact result contract (status, digest, verdict, must_fix, evidence paths). Read detailed artifacts from disk when needed; do not embed full artifacts, transcripts, test output, or parent instructions.
4. Wait only after successful spawn. `collaboration.wait_agent` is a mailbox wait without receiver IDs; legacy `wait` takes the returned child ID. Use the actual schema, not a fabricated compatibility call.
5. After a transaction finishes, refresh server state and spawn a new child for the next transaction. Do not reuse the previous child via followup_task/send_message for a new round: its accumulated context would survive. Return compact results and retain verbose evidence on disk.

`fork_turns="none"` prevents parent conversation inheritance. It does not disable provider prompt caching or remove shared system/tool/project instructions. Use the designated `sg-*` agent type when exposed. Otherwise pass the bounded role in `transaction` to the default agent.

### Model Selection (Codex)

Each caller, including `sg-designer` and `sg-implementer`, chooses the model and reasoning effort for its immediate child on every transaction. Apply explicit user constraints first. Carry any constraints for grandchildren inside `transaction`. Use `list_agent_models` when available (reuse the result within the same caller), or the runtime's advertised options. Choose by capability and supported effort, never by a guessed version number.

| Work in this transaction | Preferred model and effort |
|---|---|
| `sg-scout` locating files, symbols or references | Fast, inexpensive model (e.g. Luna), high |
| Cross-module tracing, routine `sg-worker` edits, ordinary `sg-implementer` coordination or `sg-coder` tasks | General coding model (e.g. Sol), medium |
| Ordinary `sg-designer` work, plan decomposition by `sg-worker`, independent review by `sg-verifier` | General coding model, high |
| Harness design (`design.harness`), `designtla`, changes to concurrency, state transitions or security boundaries, and verification of that work | Strong reasoning model (e.g. Astra), high |

Use the strong reasoning row for the affected fix and review if the same issue survives a fix or work resumes after a confirmed STALLED continuation. Pass the affected issue and confirmed retry reason in `transaction` when delegating further. This context never grants approval. Use only confirmed signals in the current transaction and bounded state. A later round alone does not imply recurrence. Reassess unrelated tasks independently.

Pass the choice as tool arguments, e.g. `spawn_agent(agent_type=role, task_name=..., message=..., fork_turns="none", model=chosen_id, reasoning_effort=effort)`. Keep the role and history isolation. Respect any runtime locks. If the preferred model is absent, choose the closest supported fit. Omit unsupported or unknown overrides to use runtime defaults. If an explicit user requirement cannot be met, report the conflict instead of silently substituting.

## Subagent Delegation for Implementation (all lifecycle phases, SKILL.state)

To prevent token explosion ($\mathcal{O}(T^2)$) and self-evaluation bias, **delegate work to ephemeral subagents in every phase, including `design` and `plan`, not only `implement`**, and protect the parent orchestrator's context:

- **Strict rules for the orchestrator (parent agent)**:
  1. The parent only manages the FSM lifecycle (`loop_open`, `loop_state`) and dispatches workers.
  2. **Never self-score, extract evidence, compute hashes, or iterate on scripts in the parent context.** Doing so causes a context explosion (80+ steps / 1.4M+ tokens).
  3. Delegate drafting and revising artifacts to `sg-worker`, and always delegate objective verification, evidence collection, and `score_submit` to `sg-verifier`.
  4. Recover state only from the Canonical State $\Sigma_t$ returned by the server (the bounded triad $(P, \Sigma_t, O_t)$ from `loop_state(projection: "skill_state")`), never by tracing past conversation history.

- **Delegation by phase**:
  - **`design`**: For `strict-goal design <instruction>`, delegate to the design supervisor `sg-designer` (Claude Code: `Agent(subagent_type="sg-designer", prompt=...)`; Antigravity: `invoke_subagent`). `sg-designer` drives the FSM lifecycle, drafting and revision through an external CLI (configured in `strict-goal.config.json` or similar and run via `helper.js design-draft` / `design-fix`) or by autonomous drafting, and the scoring loop with `sg-verifier`. **When the design phase alone is complete (the server returns FINAL), do not advance to plan/implement; report the finalized design document path (`docs/design-<topic>.md`) and digest to the parent, then stop.**
  - **`plan`**: Using the upstream design document as input, delegate task decomposition and DAG creation to `sg-worker`. Delegate verification and scoring to `sg-verifier`.
  - **`implement`**: Run the hierarchical delegation below.

In chained runs (`design` → `plan` → `implement`) or complex projects, **delegating the `implement` phase to a subagent (`sg-implementer` / `sg-coder` / `self`) is strongly recommended** to protect the main orchestrator's context from token exhaustion and test output noise:

- **Antigravity**:
  Call `invoke_subagent` with `TypeName: "self"` (or custom supervisor), passing:
  `Role: "Implementation Supervisor"`, `Workspace: "inherit"`, `Model` selected per `Model Selection (Antigravity)` below, and a prompt such as:
  `"Execute strict-goal implement <plan_doc_path>. Pin upstream plan digest, sequentially delegate plan tasks to grandchild workers (sg-worker), delegate adversarial verification and scoring to sg-verifier (enforcing fault-finding and strict deductions), run autonomous loop until the server returns FINAL, and report back with the finalized digest."`
- **Claude Code**:
  - Direct execution: Launch `sg-coder` subagent via `Agent(subagent_type="sg-coder", prompt=...)`.
  - Hierarchical execution (recommended): Launch `sg-implementer` supervisor via `Agent(subagent_type="sg-implementer", prompt=...)`. The supervisor sequentially dispatches each task to `sg-worker` (`Agent(subagent_type="sg-worker", prompt=...)`), then calls `sg-verifier` (`Agent(subagent_type="sg-verifier", prompt=...)`) for scoring.
- **Hierarchical Task Delegation (supervisor → grandchild task workers)**:
  The `sg-implementer` subagent acts as an in-loop supervisor:
  1. Opens the session via `loop_open` and parses `tasks[]` from upstream `plan`.
  2. Sequentially spawns a grandchild subagent for each discrete transaction:
     - `sg-scout`: Investigates target files and symbols, returning only a factual summary without polluting parent context.
     - `sg-worker`: Focuses strictly on implementing a single task or `must_fix` item and passing its tests.
     - `sg-verifier`: Executes adversarial inspection, runs test suites, finds edge-case flaws, commits the artifact, and submits penalized scores.
  3. If server returns `ITERATING`, the supervisor extracts `must_fix` and `weaknesses`, delegates fixes to `sg-worker`, and repeats verification until server returns FINAL.

### Model Selection (Antigravity)

Apply this section only when your runtime exposes `invoke_subagent` (Antigravity). `Agent(...)`, `spawn_agent`, and other hosts ignore it. Each caller, including `sg-designer` and `sg-implementer`, chooses `Model` (`"flash_lite"`, `"flash"`, `"pro"`, or `"inherit"`) per transaction rather than fixing a model in `.agents/agents/sg-*.md` frontmatter (`model: inherit` stays the fallback).

Apply explicit user model constraints first and carry any constraints for grandchildren inside `Prompt`. Use the designated `sg-*` `TypeName` when exposed, or `"self"` (or `"research"` for read-only `sg-scout` lookup when MCP search is not required). Spawn a fresh `invoke_subagent` per transaction or round instead of reusing a previous worker via `send_message`, passing bounded `skill_state` from `loop_state({ session_id, projection: "skill_state", include: [] })`.

| Work in this transaction | `Model` |
|---|---|
| `sg-scout` locating files, symbols, or call sites | `"flash_lite"` |
| Cross-module `sg-scout` tracing, routine `sg-worker` single-task edits, ordinary `sg-implementer` / `sg-coder` coordination, or `sg-designer` when an external CLI (`design-draft` / `design-fix`) performs drafting | `"flash"` |
| Ordinary `sg-designer` autonomous drafting or plan decomposition by `sg-worker` | `"inherit"` |
| Every `sg-verifier` review, harness design (`design.harness`), `designtla`, and changes to concurrency, state transitions, or security boundaries | `"pro"` |

Never pass `"inherit"` to `sg-verifier`: a supervisor running on `"flash"` would hand that tier down to the reviewer.

Escalate to `"pro"` for the affected fix and re-review if the same `must_fix` item or issue survives a previous fix, or when work resumes after a confirmed `STALLED` (`resolve: continue`) continuation. Pass the affected issue and confirmed retry reason in `Prompt` when delegating further (this context never grants approval). Use only confirmed signals in the current transaction and bounded state; a later round alone does not imply recurrence, and unrelated tasks are reassessed independently.

Pass the choice as a tool argument, e.g. `invoke_subagent(TypeName=role_or_self, Role=..., Workspace="inherit", Model=chosen_model, Prompt=...)`. If a chosen tier is unavailable or fails, report the error and ask the user before switching models rather than silently overriding an explicit user constraint.

### Responsibility Split

| Responsibility / Decision Item | Server (strict-goal) | Skill (SKILL.md) | Parent Agent (Orchestrator) | Child Workers (sg-scout / sg-worker / sg-verifier) |
|---|---|---|---|---|
| Pass/Fail Judgment (verdict) | Server only (computes & finalizes) | Not involved | Receives & confirms result only | Not involved |
| FSM State Management & Persistence | Server only (persists to disk) | Not involved | Not involved | Not involved |
| Bounded Context Projection (P, Sigma_t, O_t) | Provides (generates projection data) | Defines invocation syntax | Retrieves & injects into child workers | Consumes as input |
| Subagent Lifecycle (Spawn / Terminate) | Not involved | Guides workflow & procedures | Controls execution | Terminates upon completing own task |
| Code Investigation & Exploration | Not involved | Not involved | Not involved | Executed by `sg-scout` |
| Code Editing & Unit Testing | Not involved | Not involved | Not involved | Executed by `sg-worker` |
| Test Execution, Scoring, & Artifact Commit | Accepts, verifies, or rejects | Outlines guidelines | **Self-scoring strictly prohibited (delegation required)** | **`sg-verifier` exclusively handles flaw detection, penalty deductions, commit, & scoring** |

- The subagent runs the full implement loop autonomously until the server returns FINAL, then reports back with the finalized digest and test summary.

## Procedure

1. **Call loop_open FIRST before writing code**:
   Do NOT start editing files or implementing code before opening a session.
   Parse the objective and formulate a 20+ character task description.
   - In `loop_mode:"implement"`, you MUST supply `upstream` (`{ session_id, artifact_digest }`). If omitted in prompt, auto-resolve it: read `.strict-goal/index.json` to find the latest session where `loop_mode` was plan and server returns FINAL (or inspect via `loop_state`), then retrieve its `session_id` and `current_artifact.digest`.
   - Call `loop_open` immediately. Pass `workspace_dir` (current workspace root directory) so session data and the live dashboard are saved to `.strict-goal/` in your current workspace, even if the MCP server was started in a different directory. For a new session, pass mode:"create" + loop_mode + task + rubric_preset (and upstream for plan/implement); to resume, pass mode:"resume" + session_id. Always pass a fresh unique string as submission_id.
   - Calling `loop_open` puts the session in DRAFTING state and immediately updates the live dashboard (`<data_dir>/dashboard/index.html` and `<session_id>.html`).
2. Follow the returned next_action. Proceed to write code, edit files, and run tests only after the session is created and in DRAFTING. Repeat this loop.
   - For stateful designs, follow the round-1 TLC procedure in the sg-designer definition (strict-goal/agents/sg-designer.md). Run the check and address design counterexamples in DRAFTING before the first artifact commit.

3. artifact_commit — submit the full artifact every time (not a diff).
   Pass the round the server returned back as expected_round.
   - For markdown/plan artifacts saved on disk, pass `source_path` (path under the workspace root,
     e.g. `"specification.md"`) instead of `content`. The server reads the file itself, so the
     full text never round-trips through your output. Use `content` only for text that has no file.
   - **After `artifact_commit`, freeze the artifact until `score_submit` returns.** The session is in
     `SCORING`; a second commit is `E_STATE_VIOLATION`, and the verifier's excerpts must match the
     committed digest, so editing now only forces you to revert. Warnings on the commit response
     (`over_budget`, `near_total_rewrite`, …) are inputs for the *next* round, not a reason to re-edit.
   addresses must always include the criterion id at the head of the previous must_fix.
   - In loop_mode:"implement", pass files + manifest_command + manifest_output_sha256 +
     test_inventory instead of content. If you modified a test file, put its diff in
     test_inventory.diffs.
   - Tip: run `node strict-goal/server/helper.js fileset <paths...>` to compute files sha256 and manifest digest in one step.
4. score_submit — **Delegate to `sg-verifier` (Adversarial Verifier)**.
   **Do NOT self-score if you are the author.**
   - The exact argument shape (including every `evidence` kind) is returned by the server in
     `next_action.input_skeleton`; hand it to the verifier. Never read the server source or tests to
     discover formats.
   Grading yourself generously gains nothing and circumvents iterative improvement.
   The verifier inspects for boundary gaps, fragile assertions, and unhandled errors, strictly penalizing scores (6–8 in Round 1) to trigger `must_fix`:
   - **Crucial for implement (`fileset`)**: The server does NOT read workspace files on disk. Its artifact body is the raw manifest JSON (`sha256-<digest>.manifest.json`).
     - Never use `kind:"locator"` with excerpts from source/test/doc file contents; it will fail with `E_EVIDENCE_NOT_FOUND`.
     - For `plan_task_completion` & upstream plan references, use `kind:"upstream"` (excerpt matching the pinned upstream plan JSON). `verification:"auto"` criteria strictly require at least one `kind:"command"` evidence (`E_EVIDENCE_KIND`).
     - For code quality, test coverage, diffs, and docs, prefer `kind:"command"` (e.g. `test`, `clippy`, `diff` command outputs with exit code and `target_digest`).
     - If using `kind:"locator"` on a fileset, excerpt MUST match the exact pretty-printed manifest JSON line (e.g., `  "path": "src/dict.rs"` with quotes and indent intact).
   - In implement, command evidence must always include target_digest (the digest returned by
     the most recent artifact_commit).
   - Tip: run `node strict-goal/server/helper.js test-run "<test command>"` to run tests and output test_inventory and command evidence JSON.
5. Dispatch by the returned state and next_action:
- If the server returns FINAL, the phase is complete. If chained, advance to the next mode linking the upstream digest. The server alone determines FINAL; never claim FINAL yourself.
- If the server returns ITERATING, resolve must_fix and go back to step 3.
- If the server reports STALLED, follow Chat Approval below; do not continue editing or scoring automatically.
- If the session is ESCALATED, recover the pending next_action and wait for the user's explicit decision. Use its action (resolve, kickback, or reopen); do not substitute resolve for every approval.

## When Upstream Changes

If state becomes SUPERSEDED, read the new upstream via loop_state{include:["upstream"]}, then
call escalate{action:"rebase", upstream_digest:<current>}. The server tells you which criteria
need re-scoring — fix only those. Don't redo everything.

## When Upstream Is Flawed

Don't paper over an upstream flaw downstream. Identify the upstream target_criteria and describe why a kickback is needed.
Follow the Kickback branch of Chat Approval below: request_human with approval_channel:"chat" and target_criteria, then wait for the user's reply through the parent.
After explicit approval, use the returned kickback input skeleton, preserving escalation_id and target_criteria and adding the user's verbatim human_reply.
The server records and consumes that confirmation, reopens the upstream, and freezes the downstream until the upstream is fixed. An ordinary resolve(continue) cannot authorize this kickback.

## Checking Version

To check the installed version of strict-goal:
- Server CLI: `node strict-goal/server/main.js --version` (or `-v`)
- Helper CLI: `node strict-goal/server/helper.js version` (or `--version`)

## When Context Is Lost

Call loop_state with the session_id and projection: "skill_state".
The server returns the bounded execution triad (P, Sigma_t, O_t):
- immutable_spec: task specification and criteria summary.
- canonical_state: current round, state, must_fix items, and trial history.
- recent_observation: sanitized observation from the previous step.
Everything you need comes back in under 4,000 characters. Don't try to recall from memory.

## Human-Readable Dashboard

Every state-changing call (loop_open/artifact_commit/score_submit/escalate/rubric_amend)
auto-regenerates a static HTML dashboard under `<data_dir>/dashboard/`: `index.html` lists every
known session grouped by chain, and `<session_id>.html` shows round, state, verdict,
per-criterion scores/weakness, must_fix, and next_action for one session. No tool call is
needed to see current progress — just open the file in a browser.

## When the Tool Is Unavailable (Degraded Mode)

If the MCP server isn't running or is unreachable due to a failure, do not claim FINAL.
Always prepend the following string to the artifact:

UNVERIFIED-COMPLETE: strict-goal server unavailable

Save the fallback journal to `./strict-goal-fallback.json` (or `.strict-goal/fallback-journal.md`)
in the workspace.

Degraded-mode requirements per mode:
- design — list every rubric criterion in the document and append a self-scoring table (score,
  rationale, weakness) at the end. Never claim FINAL yourself.
- plan — same as above, plus manually topologically sort the task dependencies to show there's no
  cycle. Cross-check design_refs by hand against the design document's headings.
  Never claim FINAL yourself.
- implement — same as above, plus always attach test run results (command, exit code, count). Do
  not assert this artifact is safe to merge or deploy. Explicitly request human review.
  Never claim FINAL yourself.


## Chat Approval: All Human Decisions

### Shared rules
- Every escalate call requires session_id, a fresh submission_id, action, and note (40-4000 characters). Use the actual session ID and a concrete explanation.
- Use approval_channel:"chat" when requesting approval. Human decisions use escalation_id + human_reply exclusively; no file contents or secrets authorize any action.
- The session owner reports the pending ID, reason, proposed action, and target criteria to the parent. The parent asks the user in chat and passes back the decision and actual reply. When working directly with the user, ask in the same chat.
- Wait for explicit approval of the presented action. Silence, elapsed time, task-start permission, and another agent's own decision are insufficient. A short "yes" works when the question identifies one action; clarify ambiguous replies.
- Supply human_reply verbatim. While waiting, do not modify artifacts, score, or restart. The server checks and consumes the pending ID and records the reply; it does not authenticate the speaker. Explicit user instructions take precedence.
- If already ESCALATED, use the pending next_action. Do not call request_human again. Recover its ID and action through loop_state(projection:"skill_state") or loop_open(mode:"resume"); follow the returned skeleton with a fresh submission_id after receiving the reply.
- Existing pending records from earlier servers are interpreted as chat confirmations. No extra file is needed. Never fall back to reading a secret file when approval fails; inspect the returned validation or state error.

### STALLED and automatic ESCALATED
1. If STALLED, call request_human with approval_channel:"chat" and approval_action:"resolve"; omit target_criteria.
2. If score_submit returns ESCALATED for chain_budget_exhausted or relaxation_pending_approval, a confirmation already exists. Use its next_action and escalation_id directly, including after resume.
3. Present the reason, blocking criteria, and proposed choice: continue / accept_as_is / relax_rubric / abort. Explain the additional round budget when proposing continue. Wait for the user's explicit selection.
4. Call resolve with the pending escalation_id, selected resolution, human_reply, session_id, fresh submission_id, and note.

### Kickback
1. Call request_human with approval_channel:"chat", approval_action:"kickback", target_criteria containing upstream criterion IDs, and a note explaining the flaw. The server may create this request even after it returns FINAL or FINAL_WITH_RELAXATION; server-only FINAL authority still applies.
2. Present the upstream flaw and target_criteria; wait for explicit permission. Upstream artifacts remain unchanged during approval wait.
3. Call kickback using the pending escalation_id, verbatim human_reply, and the same target_criteria. Use the returned skeleton; omit resolution.
4. The server consumes the confirmation, reopens the upstream into DRAFTING, and freezes downstream into FROZEN. Repair upstream and rebase before continuing downstream.
5. An ordinary pending resolve confirmation may be reused if the user specifically approves kickback and its target criteria. A kickback-specific confirmation requires its original targets and cannot authorize continue, accept_as_is, or relax_rubric.

### Reopen
1. To revise an artifact after the server returns FINAL or FINAL_WITH_RELAXATION, call request_human with approval_channel:"chat", approval_action:"reopen", and the reason. Never claim FINAL yourself.
2. Present the artifact and proposed revision, then wait for explicit permission to reopen.
3. Call reopen with its pending escalation_id and verbatim human_reply. The confirmation is bound to the finalized artifact digest; the server records the decision and returns DRAFTING with the next round.

A typed kickback or reopen confirmation can be resolved with abort only when the user explicitly chooses termination. Refusing the proposed action does not itself authorize abort. Wrong or consumed IDs, empty replies, changed targets, and invalid preconditions are rejected; precondition failures preserve the pending confirmation.
See docs/spec/chat-approval.md for the approval contract and examples.
