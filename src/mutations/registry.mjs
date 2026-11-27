import { arithmeticOperator } from './arithmetic.mjs';
import { boundaryOperator } from './boundary.mjs';
import { booleanOperator } from './boolean.mjs';
import { literalOperator } from './literal.mjs';
import { returnsOperator } from './returns.mjs';
import { branchesOperator } from './branches.mjs';
import { argumentsOperator } from './arguments.mjs';

export const mutationOperators = [
  arithmeticOperator,
  boundaryOperator,
  booleanOperator,
  literalOperator,
  returnsOperator,
  branchesOperator,
  argumentsOperator
];

export function operatorVersions() {
  return Object.fromEntries(mutationOperators.map((operator) => [operator.id, operator.version]));
}
