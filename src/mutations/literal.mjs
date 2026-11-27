import { walk } from '../parser.mjs';
import { candidateBase } from './utils.mjs';

function perturbedNumber(value) {
  if (value === 0) {
    return 1;
  }
  if (value === 1) {
    return 0;
  }
  if (Number.isInteger(value)) {
    return value > 0 ? value - 1 : value + 1;
  }
  return Number((value + 0.5).toFixed(6));
}

export const literalOperator = {
  id: 'literal-perturbation',
  version: '1.0.0',
  label: 'Literal perturbation',
  createMutations(ast, source) {
    const candidates = [];
    walk(ast, (node, parent, ancestors) => {
      if (node.type !== 'Literal' || typeof node.value !== 'number') {
        return;
      }
      if (parent && parent.type === 'UnaryExpression' && (parent.operator === '-' || parent.operator === '+')) {
        return;
      }
      const next = perturbedNumber(node.value);
      if (!Number.isFinite(next) || next === node.value) {
        return;
      }
      const replacement = String(next);
      candidates.push(candidateBase(
        node,
        [{ start: node.start, end: node.end, text: replacement }],
        String(node.value),
        replacement,
        `perturb numeric literal ${node.value} to ${replacement}`,
        {
          mutationKind: 'literal',
          value: node.value,
          mutatedValue: next,
          expression: source.slice(node.start, node.end)
        },
        ancestors
      ));
    });
    return candidates;
  }
};
