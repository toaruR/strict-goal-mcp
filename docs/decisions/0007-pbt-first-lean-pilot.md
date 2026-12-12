---
type: decision
status: active
owner: ai
related:
  - strict-goal/presets/implement.json
  - strict-goal/agents/sg-worker.md
  - docs/spec/specification.md
---
# 0007 implement のテストは PBT を基本とし、Lean 4 は判定の試行導入にとどめる

## 背景
`implement` フェーズのテストを強くする手段として、property-based test(PBT)と Lean 4 を検討した。
通常の PBT は判定を実装と同じ言語で書くため、判定側の誤りで「正しいのに落ちる」「誤りが通る」が起きうる。
これに対し、判定を Lean 4 で書き、仕様との一致を証明してから PBT の正解に使う方式がある。
この方式が本プロジェクトに見合うかを、対象ごとに評価した。

| 対象 | Lean 4 の効果 | 理由 |
|---|---|---|
| 合否式(加重平均・最小点・`min_rounds`) | 低い | 判定が数行で、JS でも誤りにくい |
| `buildMustFix` の並び順・停滞検知・チェーン予算 | 中程度 | 判定は単純な比較。JS の参照実装との差分 PBT で足りる |
| FSM 遷移・課題台帳の遷移・承認の一回消費 | 中〜高 | `designtla` の TLC が既にあり、その状態グラフを正解にできる |
| アンチゲーミング検査の組み合わせ(stale → inflation → jump の順序、v2 束縛) | 高い | 分岐が多く、JS の判定は実装をなぞりやすい |
| `matchesExcerpt` の正規化 | 低〜中 | 冪等性などの性質は PBT だけで書ける |

Lean 4 には次の制約もある。
- 証明できるのは判定と Lean 上の仕様の一致までで、自然言語の仕様(§3.2)との一致は人の確認に残る。
- elan / lake の導入(Windows を含む)、判定の実行ファイル化と Node との JSON 連携、件数が多いときの一括実行が要る。
- sg-worker に Lean の証明を書かせると失敗と周回が増え、必須化すると `STALLED` の原因になる。

## 決定
- `implement` ルーブリックに `property_based_tests`(weight 2, auto)を追加する。シードと試行回数の固定、性質ごとのテスト ID、反例の回帰テスト化を求める。
- sg-worker の規約に PBT の書き方を追記する。PBT の判定は JS の参照実装との差分で書く。
- FSM と課題台帳は、TLC の状態グラフを PBT の正解に使う方向で検討する。
- Lean 4 はアンチゲーミング検査の組み合わせ1か所で試行し、見つかったバグ数と周回コストを測ってから適用範囲を決める。
- Lean 4 による検証はルーブリックの必須項目にしない。

## 結果
- 新規の `implement` セッションでは、該当ロジックへのシード固定 PBT がないと `property_based_tests` が 9 点に届かない。該当ロジックがない場合は `change_note` とコマンド根拠で示す。
- `implement` の auto 基準の比率は 7/9 から 8/10 になった。
- Lean 4 の採否は試行の結果で改めて決める。決めたときはこの ADR を `superseded` にし、新しい ADR を書く。
