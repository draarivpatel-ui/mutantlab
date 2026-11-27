import { walk } from '../parser.mjs';
import { candidateBase } from './utils.mjs';

export const booleanOperator = {
  id: 'boolean-inversion',
  version: '1.0.0',
  label: 'Boolean inversion',
  createMutations(ast, source) {
    const candidates = [];
    walk(ast, (node, parent, ancestors) => {
      if (node.type === 'UnaryExpression' && node.operator === '!') {
        candidates.push(candidateBase(
          node,
          [{ start: node.start, end: node.start + 1, text: '' }],
          '!',
          'remove negation',
          'remove a boolean negation',
          {
            mutationKind: 'boolean',
            expression: source.slice(node.start, node.end),
            argument: source.slice(node.argument.start, node.argument.end),
            inversion: 'remove-not'
          },
          ancestors
        ));
      }
      if (node.type === 'Literal' && typeof node.value === 'boolean') {
        const replacement = node.value ? 'false' : 'true';
        candidates.push(candidateBase(
          node,
          [{ start: node.start, end: node.end, text: replacement }],
          String(node.value),
          replacement,
          `invert boolean literal ${node.value}`,
          {
            mutationKind: 'boolean',
            expression: source.slice(node.start, node.end),
            inversion: 'boolean-literal'
          },
          ancestors
        ));
      }
    });
    return candidates;
  }
};
