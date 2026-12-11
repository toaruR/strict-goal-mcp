import { normalize } from '../hash/digest.js';
import { TRANSITIONS_END, TRANSITIONS_START } from '../tlc/transitions.js';

function visibleMarkdown(markdown) {
  let fence;
  const lines = normalize(markdown).split('\n').map((line) => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker?.[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      return '';
    }
    if (marker) {
      fence = marker[1];
      return '';
    }
    return line;
  });
  return lines.join('\n').replace(/<!--[\s\S]*?(?:-->|$)/g, (comment) =>
    comment === TRANSITIONS_START || comment === TRANSITIONS_END ? comment : comment.replace(/[^\n]/g, ''));
}

function reject(message, reason, path, detail = {}) {
  throw Object.assign(new Error(message), { code: 'E_VALIDATION', detail: { reason, path, ...detail } });
}

function findDuplicateTable(lines) {
  for (let i = 0; i + 1 < lines.length; i += 1) {
    if (!/^\s*\|?\s*:?-{3,}:?\s*\|/.test(lines[i + 1])) continue;
    const columns = lines[i].normalize('NFKC').replaceAll('`', '').toLowerCase().split('|');
    const before = columns.some((cell) => /遷移前|遷移元|変更前|現在(?:の)?状態|現状態|元の状態|^\s*(?:現在|from|current|source|before)(?:\s+state)?\s*$/.test(cell));
    const after = columns.some((cell) => /遷移後|遷移先|変更後|次(?:の)?状態|^\s*(?:次|to|target|next|after)(?:\s+state)?\s*$/.test(cell));
    const namedPair = columns.some((cell) => /^[a-z]\w*\s*$/.test(cell.trim()) && columns.some((next) => next.trim() === `${cell.trim()}'`));
    if ((before && after) || namedPair) return i;
  }
  return -1;
}

function contradictsStuttering(text, report) {
  if (!report.implicitStuttering && !report.explicitStuttering) return false;
  const line = text.normalize('NFKC').replaceAll('`', '').replace(/[′’]/g, "'");
  const everyStep = /(?:全(?:ての|て)?|すべての?|各|毎|あらゆる)\s*ステップ|\b(?:all\s+(?:temporal\s+)?steps|(?:every|each)\s+(?:temporal\s+)?step)\b/iu;
  const changes = /反転|切り替|変わ(?:る|り|って)|変化(?:する|し続け)|[a-z]\w*'\s*=\s*1\s*-\s*[a-z]\w*|\b(?:flip|change|toggle|switch)(?:s|es)?\b/iu;
  const disclaimer = /とは限ら|わけではな|(?:反転|変化)しない(?:場合|こと)|not\s+(?:every|all|each)|need not|may not/iu;
  const scopedToNext = /\bNext\s*(?:の|における)\s*(?:全(?:ての?)?|すべての?|各|毎)\s*ステップ|\b(?:all|each|every)\s+Next\s+steps?\b/iu;
  const forbidsStuttering = /(?:状態不変(?:ステップ)?|スタッタリング)\s*(?:を|は|が)?\s*(?:許さない|許容しない|禁止|存在しない)|\bno\s+stuttering\b|\bstuttering\s+(?:is\s+)?(?:forbidden|impossible|not allowed)\b/iu;
  const deniedUniversal = /\b(?:is|was)\s+(?:(?:incorrect|wrong)\s+to\s+(?:say|claim|assert)\s+(?:that\s+)?|not\s+true\s+that\s+)(?:all\s+(?:temporal\s+)?steps|(?:every|each)\s+(?:temporal\s+)?step)\b/giu;
  return line.split(/(?<=[。！？!?])|(?<=\.)\s+/u).some((sentence) => {
    const claim = sentence.replace(deniedUniversal, '');
    const nextOnly = scopedToNext.test(claim);
    return forbidsStuttering.test(claim) || ((everyStep.test(claim) || nextOnly) && changes.test(claim)
      && !disclaimer.test(claim) && (!nextOnly || report.explicitStuttering));
  });
}

export function verifyTlcMarkdown(markdown, report, path) {
  const lines = visibleMarkdown(markdown).split('\n');
  const start = lines.indexOf(TRANSITIONS_START);
  const end = lines.indexOf(TRANSITIONS_END);
  if (start < 0 || end <= start || lines.lastIndexOf(TRANSITIONS_START) !== start || lines.lastIndexOf(TRANSITIONS_END) !== end
      || normalize(lines.slice(start, end + 1).join('\n')) !== normalize(report.markdown)) {
    reject('Include exactly one current TLC transition block from helper.js design-tlc-markdown', 'tlc_markdown_transitions', path);
  }

  const outside = lines.map((line, i) => i < start || i > end ? line : '');
  const duplicate = findDuplicateTable(outside);
  if (duplicate >= 0) {
    reject('Use the generated TLC transition block for transition tables', 'tlc_markdown_duplicate_table', path, { line: duplicate + 1 });
  }
  const contradiction = outside.findIndex((line) => contradictsStuttering(line, report));
  if (contradiction >= 0) {
    reject('Markdown asserts that all steps change state or forbids stuttering, but the model permits unchanged steps',
      'tlc_markdown_stuttering', path, { line: contradiction + 1 });
  }
}
