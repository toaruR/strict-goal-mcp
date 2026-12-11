import { createHash } from 'node:crypto';

export const TRANSITIONS_START = '<!-- strict-goal-transitions:start -->';
export const TRANSITIONS_END = '<!-- strict-goal-transitions:end -->';
export const MAX_TRANSITION_DUMP_BYTES = 16 * 1024 * 1024;
const MAX_EXAMPLES = 20;

function readGraph(dot, distinctStates) {
  const lines = dot.replaceAll('\r\n', '\n').split('\n');
  if (lines[0] !== 'strict digraph DiskGraph {') throw new Error('unrecognized TLC state graph');

  const states = new Map();
  const edges = [];
  let clusterClosed = false;
  for (const line of lines.slice(1)) {
    // TLC can append a separate liveness graph after this state graph.
    if (line.trim() === '}') {
      clusterClosed = true;
      break;
    }
    const node = line.match(/^\s*(-?\d+)\s+\[label="((?:\\.|[^"\\])*)"[^\]]*\];?\s*$/);
    if (node) {
      states.set(node[1], node[2].replace(/\\(["\\n])/g, (_, c) => c === 'n' ? '\n' : c));
      continue;
    }
    const edge = line.match(/^\s*(-?\d+)\s*->\s*(-?\d+)\s*\[([^\]]+)\];?\s*$/);
    if (edge) {
      edges.push({ from: edge[1], to: edge[2], implicit: edge[3] === 'style="dashed"' });
      continue;
    }
    if (/^\s*-?\d/.test(line)) throw new Error('unrecognized TLC state or transition');
  }
  if (!clusterClosed || states.size !== distinctStates || edges.some(({ from, to, implicit }) =>
    !states.has(from) || !states.has(to) || (implicit && from !== to))) {
    throw new Error('incomplete TLC state graph');
  }
  return { states, edges };
}

// Recognize bracketed actions only in configurations that use a temporal specification.
// Ignore strings, line comments and nested block comments when searching the source.
function withoutCommentsOrStrings(input) {
  const text = input.toString('utf8');
  let depth = 0;
  let code = '';
  for (let i = 0; i < text.length; i += 1) {
    const pair = text.slice(i, i + 2);
    if (pair === '(*') {
      if (depth === 0) code += ' ';
      depth += 1;
      i += 1;
    } else if (depth && pair === '*)') {
      depth -= 1;
      i += 1;
    } else if (!depth) {
      if (pair === '\\*') {
        const end = text.indexOf('\n', i);
        if (end < 0) break;
        i = end;
        code += '\n';
      } else if (text[i] === '"') {
        code += ' ';
        while (++i < text.length && text[i] !== '"') {
          if (text[i] === '\\') i += 1;
        }
      } else {
        code += text[i];
      }
    }
  }
  return code;
}

function renderCell(label) {
  const shortened = label.length <= 120 ? label
    : `${label.slice(0, 120)}… (${createHash('sha256').update(label).digest('hex').slice(0, 12)})`;
  return shortened.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('|', '&#124;').replaceAll('`', '&#96;').replaceAll('\\', '&#92;')
    .replaceAll('*', '&#42;').replaceAll('_', '&#95;').replaceAll('[', '&#91;').replaceAll(']', '&#93;')
    .replaceAll('\n', '<br>');
}

export function buildTransitionReport(dot, distinctStates, model, config) {
  const { states, edges } = readGraph(dot, distinctStates);
  const implicitStuttering = edges.some(({ implicit }) => implicit)
    || (/^\s*SPECIFICATION\b/m.test(withoutCommentsOrStrings(config))
      && /\]\s*_\s*(?:[A-Za-z]|<<|\()/u.test(withoutCommentsOrStrings(model)));
  const explicitStuttering = edges.some(({ from, to, implicit }) => !implicit && from === to);
  const rows = [...new Set(edges.filter(({ implicit }) => !implicit)
    .map(({ from, to }) => `| ${renderCell(states.get(from))} | ${renderCell(states.get(to))} |`))].sort();
  const description = [];
  if (implicitStuttering) {
    description.push('Bracketed actions can allow a step with unchanged state (stuttering). The table lists transitions enumerated by TLC and does not exclude implicit stuttering.');
  }
  if (explicitStuttering) {
    description.push('The enumerated transitions include a step with unchanged state.');
  }
  return {
    implicitStuttering,
    explicitStuttering,
    markdown: [
      TRANSITIONS_START,
      '### TLC transition examples',
      '',
      `TLC explored ${distinctStates} distinct state(s) under the submitted configuration. Showing ${Math.min(rows.length, MAX_EXAMPLES)} of ${rows.length} distinct enumerated transition row(s).`,
      ...description,
      '',
      '| From state | To state |',
      '| --- | --- |',
      ...rows.slice(0, MAX_EXAMPLES),
      TRANSITIONS_END,
    ].join('\n'),
  };
}
