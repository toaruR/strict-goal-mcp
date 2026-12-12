import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPreset } from '../src/rubric/presets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(__dirname, '..', '..');

function autoRatio(preset) {
  const autoCount = preset.criteria.filter((c) => c.verification === 'auto').length;
  return autoCount / preset.criteria.length;
}

test('presets/design.json の criteria が8件であること', () => {
  const preset = loadPreset(pluginRoot, 'design');
  assert.equal(preset.criteria.length, 8);
});

test('presets/plan.json の policy が max_rounds 8 / stall_window 2 / stall_epsilon 0.25 であること', () => {
  const preset = loadPreset(pluginRoot, 'plan');
  assert.equal(preset.policy.max_rounds, 8);
  assert.equal(preset.policy.stall_window, 2);
  assert.equal(preset.policy.stall_epsilon, 0.25);
});

test('presets/implement.json の policy が max_rounds 16 / stall_window 4 / stall_epsilon 0.20 であること', () => {
  const preset = loadPreset(pluginRoot, 'implement');
  assert.equal(preset.policy.max_rounds, 16);
  assert.equal(preset.policy.stall_window, 4);
  assert.equal(preset.policy.stall_epsilon, 0.2);
});

test('verification:auto の比率が design (5/8) / plan 50% / implement 80% であること', () => {
  const design = loadPreset(pluginRoot, 'design');
  const plan = loadPreset(pluginRoot, 'plan');
  const implement = loadPreset(pluginRoot, 'implement');
  assert.equal(autoRatio(design), 5 / 8);
  assert.equal(autoRatio(plan), 4 / 8);
  assert.equal(autoRatio(implement), 8 / 10);
});

test('PLUGIN_ROOT が未解決(null)のとき preset 読み込みが無効化され null を返す', () => {
  assert.equal(loadPreset(null, 'design'), null);
});

test('未知の rubric_preset 名は E_VALIDATION になる', () => {
  assert.throws(() => loadPreset(pluginRoot, 'unknown'), { code: 'E_VALIDATION' });
});

test('presets/design.harness.json の criteria が18件であること', () => {
  const preset = loadPreset(pluginRoot, 'design.harness');
  assert.equal(preset.criteria.length, 18);
  assert.equal(autoRatio(preset), 5 / 18);
});

test('dependency_conformance は外部依存の照合または非該当の点検にコマンド根拠を求める', () => {
  const preset = loadPreset(pluginRoot, 'design.harness');
  const criterion = preset.criteria.find((c) => c.id === 'dependency_conformance');
  assert.ok(criterion, 'dependency_conformance criterion should exist');
  assert.equal(criterion.verification, 'auto');
  assert.ok(criterion.anchors['9'].includes('実測値'));
  assert.ok(criterion.anchors['9'].includes('引用箇所'));
  assert.ok(criterion.anchors['1'].includes('実在しない'));
  assert.match(criterion.anchors['9'], /【非該当】.*終了コード0のコマンド/);
});

test('self_hosting は自己適用できない設計でも代表シナリオの一巡を評価する', () => {
  const preset = loadPreset(pluginRoot, 'design.harness');
  const anchor9 = preset.criteria.find((c) => c.id === 'self_hosting').anchors['9'];
  assert.match(anchor9, /それ以外は代表シナリオ/);
  assert.match(anchor9, /不備は該当する設計本文に反映/);
});

test('presets/design.json の internal_consistency.anchors.9 が実行モデル一致と計算量整合を要求していること', () => {
  const preset = loadPreset(pluginRoot, 'design');
  const anchor9 = preset.criteria.find((c) => c.id === 'internal_consistency').anchors['9'];
  assert.match(anchor9, /同期\/非同期が一致/);
  assert.match(anchor9, /計算量と明記オーダーが整合/);
});

test('numeric_roundtrip は境界値を検証し、往復と状態遷移の検証は設計に応じて要求する', () => {
  const preset = loadPreset(pluginRoot, 'design');
  const anchor9 = preset.criteria.find((c) => c.id === 'numeric_roundtrip').anchors['9'];
  assert.match(anchor9, /境界を含む2ケース以上/);
  assert.match(anchor9, /出力を後続の入力に使う設計では往復チェック/);
  assert.match(anchor9, /時間経過で状態が変わる設計では該当する状態遷移シミュレーション/);
});

test('presets/design.json の interface_completeness.anchors.9 が本文使用の設定名の網羅を要求していること', () => {
  const preset = loadPreset(pluginRoot, 'design');
  const anchor9 = preset.criteria.find((c) => c.id === 'interface_completeness').anchors['9'];
  assert.ok(anchor9.includes('本文が使用する設定名が全て存在する'));
});

test('両設計プリセットの共通基準は同じ説明と採点アンカーを使う', () => {
  const design = loadPreset(pluginRoot, 'design');
  const harness = loadPreset(pluginRoot, 'design.harness');
  for (const id of ['numeric_roundtrip', 'interface_completeness', 'failure_mode_mapping']) {
    const expected = design.criteria.find((c) => c.id === id);
    const actual = harness.criteria.find((c) => c.id === id);
    assert.equal(actual.statement, expected.statement);
    assert.deepEqual(actual.anchors, expected.anchors);
  }
});

test('両設計プリセットで採用案の簡素化を採点し、変更が不要だった場合も評価できる', () => {
  const design = loadPreset(pluginRoot, 'design');
  const harness = loadPreset(pluginRoot, 'design.harness');
  const designTradeoffs = design.criteria.find((c) => c.id === 'defense_tradeoffs');
  const harnessSimplicity = harness.criteria.find((c) => c.id === 'design_simplicity');
  for (const criterion of [designTradeoffs, harnessSimplicity]) {
    assert.equal(criterion.verification, 'manual');
    assert.match(criterion.anchors['9'], /省略・統合・既存機構の再利用/);
    assert.match(criterion.anchors['9'], /変更がなくてもよい/);
  }
  assert.match(designTradeoffs.anchors['9'], /防御策.*正当なケース/);
  assert.ok(harness.criteria.some((c) => c.id === 'defense_tradeoffs'));
  assert.ok(!harness.criteria.some((c) => c.id === 'rejected_alternatives'));
});
