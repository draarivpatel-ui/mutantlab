import { walk } from '../parser.mjs';
import { candidateBase } from './utils.mjs';

function wrongConstant(argument) {
  if (!argument) {
    return null;
  }
  if (argument.type === 'Literal') {
    if (argument.value === null) {
      return '0';
    }
    if (typeof argument.value === 'boolean') {
      return argument.value ? 'false' : 'true';
    }
    if (typeof argument.value === 'number') {
      return argument.value === 0 ? '1' : '0';
    }
    return 'null';
  }
  return 'null';
}

export const returnsOperator = {
  id: 'return-replacement',
  version: '1.0.0',
  label: 'Return replacement',
  createMutations(ast, source) {
    const candidates = [];
    walk(ast, (node, parent, ancestors) => {
      if (node.type !== 'ReturnStatement' || !node.argument) {
        return;
      }
      const replacement = wrongConstant(node.argument);
      if (!replacement) {
        return;
      }
      candidates.push(candidateBase(
        node,
        [{ start: node.argument.start, end: node.argument.end, text: replacement }],
        source.slice(node.argument.start, node.argument.end),
        replacement,
        `replace returned value with ${replacement}`,
        {
          mutationKind: 'return',
          expression: source.slice(node.start, node.end),
          returnedExpression: source.slice(node.argument.start, node.argument.end),
          replacement
        },
        ancestors
      ));
    });
    return candidates;
  }
};
