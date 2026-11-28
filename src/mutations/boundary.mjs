import { walk } from '../parser.mjs';
import { candidateBase, locateOperator } from './utils.mjs';

const SWAPS = new Map([
  ['<', '<='],
  ['<=', '<'],
  ['>', '>='],
  ['>=', '>']
]);

function numericSide(node) {
  if (node.left.type === 'Literal' && typeof node.left.value === 'number') {
    return { side: 'left', value: node.left.value };
  }
  if (node.right.type === 'Literal' && typeof node.right.value === 'number') {
    return { side: 'right', value: node.right.value };
  }
  return null;
}

export const boundaryOperator = {
  id: 'comparison-boundary',
  version: '1.0.0',
  label: 'Comparison boundary',
  createMutations(ast, source, tokens) {
    const candidates = [];
    walk(ast, (node, parent, ancestors) => {
      if (node.type !== 'BinaryExpression' || !SWAPS.has(node.operator)) {
        return;
      }
      const operatorPosition = locateOperator(source, node, tokens);
      if (!operatorPosition) {
        return;
      }
      const replacement = SWAPS.get(node.operator);
      const edit = {
        start: operatorPosition.start,
        end: operatorPosition.end,
        text: replacement
      };
      const numeric = numericSide(node);
      candidates.push(candidateBase(
        node,
        [edit],
        node.operator,
        replacement,
        `move comparison boundary from ${node.operator} to ${replacement}`,
        {
          mutationKind: 'boundary',
          left: source.slice(node.left.start, node.left.end),
          right: source.slice(node.right.start, node.right.end),
          operator: node.operator,
          mutatedOperator: replacement,
          numeric,
          expression: source.slice(node.start, node.end)
        },
        ancestors
      ));
    });
    return candidates;
  }
};
