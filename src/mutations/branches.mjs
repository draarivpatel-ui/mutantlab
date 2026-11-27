import { walk } from '../parser.mjs';
import { candidateBase } from './utils.mjs';

export const branchesOperator = {
  id: 'condition-deletion',
  version: '1.0.0',
  label: 'Condition deletion',
  createMutations(ast, source) {
    const candidates = [];
    walk(ast, (node, parent, ancestors) => {
      if (node.type !== 'IfStatement') {
        return;
      }
      const original = source.slice(node.test.start, node.test.end);
      for (const replacement of ['true', 'false']) {
        candidates.push(candidateBase(
          node.test,
          [{ start: node.test.start, end: node.test.end, text: replacement }],
          original,
          replacement,
          `replace an if condition with ${replacement}`,
          {
            mutationKind: 'condition',
            expression: source.slice(node.test.start, node.test.end),
            replacement,
            hasElse: Boolean(node.alternate)
          },
          ancestors
        ));
      }
    });
    return candidates;
  }
};
