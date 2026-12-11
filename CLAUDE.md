<!-- knowledge-kit:begin section=general-instructions version=1.17.5 -->
## Communication Style
- Use Caveman mode.
- Drop filler words, preambles, and recaps.
- Be extremely concise. Keep explanations under 2 sentences.
- Full code, minimal chatter.

## ドキュメント配置ルール
`docs/` には次の置き場以外にファイルを作らない(ルールの実体: `docs/.docs-policy.json`。整理は `/docs-tidy`)。

| 置き場 | 中身 | frontmatter の type |
|---|---|---|
| `docs/spec/` | 今どうなっているか(仕様・アーキ・設計)。書き換えて最新に保つ | `spec` |
| `docs/decisions/` | なぜそう決めたか(ADR)。書いたら変えない | `decision` |
| `docs/research/` | 調査・比較・ベンチ。`YYYY-MM-DD-slug.md` | `research` |
| `docs/guides/` | 人間向けの説明・手順・原理解説 | `guide` |
| `docs/plans/` | 計画(plan モードの成果物を含む)。`YYYY-MM-DD-slug.md`。終わったら `plans/archive/` | `plan` |
| `docs/assets/` | 画像 | — |
| `docs/exports/` | html / pdf / pptx などの派生物(正本と同じ相対パス) | — |

- `.md` の先頭に frontmatter(`type`、plan/decision は `status: draft|active|done|superseded`、`owner: ai|human`)を付ける。日付は書かない(git から分かる)。
- ファイル名は英小文字・数字・ハイフンの kebab-case。日付付きの複製(`xxx_20261015.md` 等)は作らず、元のファイルを直接更新する。
- 新しいファイルを作る前に、既存ファイルへの追記で済まないか検討する。
- ビルド・変換の作業ファイルは `docs/` の外(`.cache/` 等)に置き、最終成果物だけを `docs/exports/` に置く。

## 返信の言語
最終的な返信は日本語で出力する。

## コード検索の指示方針
- コードベースの機能調査やコード探索を行う際は、最初に MCP ツール `search` (BM25 Code Search) を優先して使用してください。
- **Claude Code での呼び出し手順**: Claude Code では MCP ツールが Deferred Tool となるため、初回呼び出し前に必ず `ToolSearch` (`select:mcp__bm25-code-search__search`) でスキーマをロードしてから `mcp__bm25-code-search__search` を実行してください。
- `search` で結果が得られない場合、または特定のシンボル名の完全一致を直接検索する場合にのみ `grep_search` や `glob` を使用してください。

## Strict-Goal & Subagents Protocol
The following protocol applies **ONLY during `strict-goal` workflows** (e.g., requests matching `strict-goal [design|plan|implement]` or within an active rubric loop). For standard non-strict-goal requests, execute directly as usual.
- **Parent Role (Zero Direct Work)**: In strict-goal sessions, the parent agent acts strictly as a lightweight dispatcher. MUST NOT perform drafting, testing, hash calculation, scoring, or exploratory scripts directly to prevent $\mathcal{O}(T^2)$ token explosion.
- **Subagent Delegation Matrix** (subagents defined under `.claude/agents/`, launch via `Agent(subagent_type="<name>", prompt=...)`):
  - `sg-designer`: In-loop design supervisor (FSM lifecycle, external CLI / autonomous draft coordination, verifier scoring).
  - `sg-worker`: Draft & modify code/docs across all phases (`design`, `plan`, `implement`).
  - `sg-verifier`: Ephemeral verification, test execution, evidence extraction, and score submission.
  - `sg-scout`: Ephemeral codebase exploration (stateless inspection without context pollution).
  - `sg-implementer`: In-loop implementation supervisor (session lifecycle & worker coordination).
  - `sg-coder`: Standalone autonomous executor for smaller self-contained goals.
- **State Externalization**: NEVER trace back through chat history. Determine state and next action solely from bounded triplet $(P, \Sigma_t, O_t)$ via `loop_state(projection: "skill_state")`.
- **Autonomous Scope Selection**: On `strict-goal design`, select rubric at `loop_open` based on prompt boundaries: generic `design` (8 criteria) for software/classes, or `design.harness` (18 criteria) for agent/harness infrastructure.
<!-- knowledge-kit:end section=general-instructions -->

<!-- knowledge-kit:begin section=recording-rules version=1.17.5 -->
## 知見の記録ルール

**作業中に重要な知見を発見したら、ユーザーの指示を待たず自動で記録すること。**

| 種類 | 記録先 | 例 |
|---|---|---|
| また踏むバグ・罠 | `CLAUDE.md` の「ハマりポイント」に追記 | 設定ミス・バージョン固有の挙動 |
| 仕様・設計の理解 | `docs/` の該当ファイルに追記 | ライブラリの挙動・APIの仕様・設計意図 |
| 一時的な作業メモ | memory/ に project タイプで記録 | 調査中の状況・次回引き継ぎ事項 |

記録したら「〇〇をハマりポイントに追記しました」と一言報告する。

`verification-promote` が有効な移植先では、通常作業中に同じ失敗を二度目に観測したら `verification-promote` として分類を開始する。
<!-- knowledge-kit:end section=recording-rules -->

<!-- knowledge-kit:begin section=gotchas version=1.17.5 -->
## ハマりポイント

<!--
書き方のルール（このコメントは残してよい）:
- 1項目 = 1箇条書き。先頭を **太字** で「何が起きるか／何に注意するか」を要約する
- 対処法・原因まで1項目内に書き切る。長くなる場合は docs/ に本文を移し、「（詳細: `@docs/xxx.md`）」と参照だけ残す
- 誤りと判明した項目は消すのではなく「以前〜と書いていたのは誤り」と経緯ごと訂正する（同じ早合点を繰り返さないため）
- 定期的な整理（重複統合・陳腐化検出・docs への分割・簡潔化）は /spec-doc が行う
-->

- （ここに知見を追記していく）
- **Git Bash の `/tmp` と Windows Python の `/tmp` は別物**: bash の `/tmp/x` を Windows Python で開くと `FileNotFoundError`（Python は `D:\tmp` を参照）。一時ファイルは scratchpad の絶対パスで統一するか、片方の環境だけで完結させること。
- **文字列置換パッチのアンカーは行末まで取る**: 短いアンカーは別節と衝突して `MATCH 2` で落ちる。置換で末尾が伸びると後から衝突することもあるため、句点を含む行末までアンカーを取ること。
- **Bash の長文ヒアドキュメントは途中切断で失敗しうる**: 数百行の日本語・コード混在を `cat >> file <<'EOF'` で流すと `unexpected EOF` になることがある。Write ツールで一時ファイルに書き `cat chunk >> target` で連結し、`grep -n '^## '` で欠落がないか確認すること。
- **`grep -o 'E_[A-Z0-9_]*'` は語境界なしだと偽陽性を出す**: `XDG_STATE_HOME` を `E_HOME` として拾うため、`\bE_[A-Z][A-Z0-9_]*\b` を使うか出現箇所を1件ずつ確認すること。
- **`score_submit` の anti-gaming 検査はスコア上昇時のみ発火し、stale が inflation/jump より先行する**: `checkEvidenceStale` / `checkScoreJump` は `currentScore <= previousScore` なら即 return する。スコアを上げて inflation や jump を単独で検証したい場合、根拠 excerpt が前周と同一だと先に `E_EVIDENCE_STALE` が飛ぶため、excerpt を新しい文に変えて stale を回避すること。また1周で3点超の加点には `exit_code: 0` の command 根拠が2件以上必須（`checkScoreJump`、→ 詳細: @docs/spec/specification.md §3.2）。
- **散文の「優先順位」は効かないが、`criterion.priority`（0〜3）で `buildMustFix` がソートされる**: 判定は全基準9点以上の最小値ゲートだが、基準に `priority` を設定することで `buildMustFix` が priority 降順・スコア昇順でソートされ、重要課題が優先提示される。
- **階層サブエージェント実行時のクライアント別探索パスの注意点**: サブエージェント定義は Claude Code が `.claude/agents/`、Codex が `.codex/agents/*.toml`、Antigravity が `.agents/agents/` を参照する。環境ごとに適切なディレクトリへ配置・追跡する必要がある（詳細: `@docs/plans/archive/design-quantitative-evaluation.md`）。
- **テスト実行環境・アサーション連動・モックに関する注意点**: `node --test` の引数罠（Windows/Node24）、並列ワーカー競合、ESM自動判定差、`subagents.test.js` / プリセット件数等のアサーション同期更新ルール（詳細: `@docs/guides/testing.md`）
- **AgentのBashツールはコマンドごとにcwdがリセットされる**: `cd` した状態は次のコマンド呼び出しに引き継がれない。ディレクトリ移動を伴うインストール・検証（例: `npx -p typescript tsc` の一時プロジェクトでの実行）は `cd <dir> && <install> && <run>` のように1コマンドにまとめること。
- **Claude Code Desktop app (Code タブ) は `settings.json`/Windowsユーザー環境変数の `ANTHROPIC_BASE_URL` を無視する**: グローバル・プロジェクトどちらの `env.ANTHROPIC_BASE_URL` (headroom proxyへの向き先) を設定しても、Code タブが起動する子プロセスの実プロセス環境は常に `https://api.anthropic.com` に固定される（`[Environment]::GetEnvironmentVariable('ANTHROPIC_BASE_URL','Process')` で確認可）。VSCode拡張版・ターミナル版 `claude` CLI はこの `env` を尊重するため、headroom計測に差が出る。Code タブでheadroom等のGatewayを使うには、アプリ本体の「サードパーティ推論の設定 → 接続」で Gateway ベースURLを直接設定する必要がある。
- **Gatewayの「認証情報の種類」＝インタラクティブサインインだと接続テストが赤のまま出ることがある**: headroom側のリクエストログでは200・`token_accounting_status: complete` で正常完了していても、Desktop app の「接続をテスト」表示は失敗のままになるケースを確認（Gateway併用時のOAuthサインイン検証にアプリ側の制限がある可能性）。「静的APIキー」はconsole.anthropic.comの生API課金キーが無いと起動失敗する（subscription契約ではキーを持たないため）。本命は「ヘルパースクリプト」＋ `claude setup-token`（subscription向け長期トークン発行コマンド）を組み合わせ、トークンを標準出力するスクリプトを指定する方式（`apiKeyHelper` と同じ規約）。※未検証、要実機確認。
- **SKILL.md での `FINAL` 記述は `skill_md.test.js` の正規表現ゲートに合わせる**: `SKILL.md` 内に `FINAL` を含める場合、スキル自身が自称・宣言していないか検査されるため、「サーバが判定した結果が FINAL」「returns FINAL」など `isServerAuthority` に合致する厳密な定型句を用いること。
- **Windows 上の Node.js `spawnSync` で `.cmd` を呼ぶ際は `shell: true` が必須**: Windows では拡張子なしコマンドや `.cmd` スクリプトを `shell: false` で起動すると `ENOENT` で失敗するため、OS 判定を行い `shell: true`（または `cmd.exe /c`）を指定すること。
<!-- knowledge-kit:end section=gotchas -->
- **`strict-goal.config.json` の `{prompt}` / `{must_fix}` を `"..."` に直埋めすると cmd.exe で壊れる**: 改行や `" & | < > ^ %` で引数分割が崩れる。stdin か `{*_file}` で渡し、helper 呼び出し側は `-` ＋ heredoc を使うこと（→ 詳細: @docs/spec/specification.md §5.3）。
- **`docs_apply.py --apply --rewrite-outside` は docs 内の非 md(json/txt)を移動すると落ちる**: 外部参照の書き換えを移動後に旧パスで読み `read_text` が `None` になり `TypeError` で止まる（移動自体は完了済み）。`outside_rewrites` を現在パスで再実行すれば冪等に再開できる。また `path.resolve(root, 'docs', 'plans', 'x.md')` のような分割指定・`../../../docs/...` の相対 URL は検出されないため、移動後は `git grep "'docs',"` とテスト全件で確認すること。
