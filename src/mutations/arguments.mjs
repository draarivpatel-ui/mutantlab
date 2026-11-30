import { walk } from '../parser.mjs';
import { candidateBase, isSimpleStaticArgument, staticKind } from './utils.mjs';

export const argumentsOperator = {
  id: 'argument-order-trap',
  version: '1.0.1',
  label: 'Argument order trap',
  createMutations(ast, source) {
    const candidates = [];
    walk(ast, (node, parent, ancestors) => {
      if (node.type !== 'CallExpression' || node.arguments.length < 2) {
        return;
      }
      for (let index = 0; index < node.arguments.length - 1; index += 1) {
        const first = node.arguments[index];
        const second = node.arguments[index + 1];
        if (!isSimpleStaticArgument(first) || !isSimpleStaticArgument(second)) {
          continue;
        }
        if (staticKind(first) !== staticKind(second)) {
          continue;
        }
        const firstText = source.slice(first.start, first.end);
        const secondText = source.slice(second.start, second.end);
        if (firstText === secondText) {
          continue;
        }
        candidates.push(candidateBase(
          node,
          [
            { start: first.start, end: first.end, text: secondText },
            { start: second.start, end: second.end, text: firstText }
          ],
          `${firstText}, ${secondText}`,
          `${secondText}, ${firstText}`,
          `swap arguments ${index + 1} and ${index + 2}`,
          {
            mutationKind: 'arguments',
            argumentIndexA: index,
            argumentIndexB: index + 1,
            first: firstText,
            second: secondText,
            call: source.slice(node.start, node.end),
            staticKind: staticKind(first)
          },
          ancestors
        ));
        break;
      }
    });
    return candidates;
  }
};
