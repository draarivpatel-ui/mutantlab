import { walk } from '../parser.mjs';
import { candidateBase, locateOperator } from './utils.mjs';

const SWAPS = new Map([
  ['+', '-'],
  ['-', '+'],
  ['*', '/'],
  ['/', '*'],
  ['%', '*'],
  ['**', '*']
]);

export const arithmeticOperator = {
  id: 'arithmetic-swap',
  version: '1.0.0',
  label: 'Arithmetic swap',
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
      candidates.push(candidateBase(
        node,
        [edit],
        node.operator,
        replacement,
        `swap arithmetic operator ${node.operator} to ${replacement}`,
        {
          mutationKind: 'arithmetic',
          left: source.slice(node.left.start, node.left.end),
          right: source.slice(node.right.start, node.right.end),
          operator: node.operator,
          mutatedOperator: replacement,
          expression: source.slice(node.start, node.end)
        },
        ancestors
      ));
    });
    return candidates;
  }
};
