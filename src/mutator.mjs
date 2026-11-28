import { parseSource, sourceHash } from './parser.mjs';
import { compactDiff } from './diff.mjs';
import { mutationOperators, operatorVersions } from './mutations/registry.mjs';

export const DEFAULT_MUTANT_CAP = 100;

export function applyEdits(source, edits) {
  if (!Array.isArray(edits) || edits.length === 0) {
    throw new Error('at least one edit is required');
  }
  const ascending = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let index = 0; index < ascending.length; index += 1) {
    const edit = ascending[index];
    if (!Number.isInteger(edit.start) || !Number.isInteger(edit.end) || edit.start < 0 || edit.end < edit.start || edit.end > source.length) {
      throw new Error('mutation edit has an invalid source range');
    }
    if (index > 0 && edit.start < ascending[index - 1].end) {
      throw new Error('mutation edits overlap');
    }
  }
  let output = source;
  for (const edit of [...ascending].reverse()) {
    output = output.slice(0, edit.start) + edit.text + output.slice(edit.end);
  }
  return output;
}

function compareText(left, right) {
  const a = String(left);
  const b = String(right);
  return a < b ? -1 : a > b ? 1 : 0;
}

function candidateSort(operatorRank) {
  return (a, b) => {
    const aStart = a.candidate.edits[0].start;
    const bStart = b.candidate.edits[0].start;
    if (aStart !== bStart) {
      return aStart - bStart;
    }
    if (a.operatorIndex !== b.operatorIndex) {
      return a.operatorIndex - b.operatorIndex;
    }
    if (a.candidate.replacement !== b.candidate.replacement) {
      return compareText(a.candidate.replacement, b.candidate.replacement);
    }
    return compareText(a.candidate.original, b.candidate.original);
  };
}

export function generateMutants(source, options = {}) {
  const parsed = options.parsed ?? parseSource(source);
  const cap = options.cap ?? DEFAULT_MUTANT_CAP;
  const operators = options.operators ?? mutationOperators;
  const operatorRank = new Map(operators.map((operator, index) => [operator.id, index]));
  const rawCandidates = [];

  operators.forEach((operator, operatorIndex) => {
    const produced = operator.createMutations(parsed.ast, parsed.source, parsed.tokens);
    for (const candidate of produced) {
      rawCandidates.push({ operator, operatorIndex, candidate });
    }
  });

  rawCandidates.sort(candidateSort(operatorRank));

  const seen = new Set();
  const mutants = [];
  let duplicateCount = 0;
  let noOpCount = 0;
  let cappedCount = 0;
  const generatedCountByType = Object.fromEntries(operators.map((operator) => [operator.id, 0]));
  const includedCountByType = Object.fromEntries(operators.map((operator) => [operator.id, 0]));

  for (const item of rawCandidates) {
    generatedCountByType[item.operator.id] += 1;
    let mutatedSource;
    try {
      mutatedSource = applyEdits(parsed.source, item.candidate.edits);
    } catch {
      noOpCount += 1;
      continue;
    }
    if (mutatedSource === parsed.source) {
      noOpCount += 1;
      continue;
    }
    const normalizedHash = sourceHash(mutatedSource);
    if (seen.has(normalizedHash)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(normalizedHash);
    if (mutants.length >= cap) {
      cappedCount += 1;
      continue;
    }

    includedCountByType[item.operator.id] += 1;
    const mutant = {
      id: `M${String(mutants.length + 1).padStart(3, '0')}`,
      operator: item.operator.id,
      operatorLabel: item.operator.label,
      operatorVersion: item.operator.version,
      line: item.candidate.line,
      column: item.candidate.column,
      original: item.candidate.original,
      replacement: item.candidate.replacement,
      description: item.candidate.description,
      edits: item.candidate.edits,
      metadata: item.candidate.metadata,
      mutatedSource,
      normalizedHash,
      diff: compactDiff(parsed.source, mutatedSource, 2)
    };
    mutants.push(mutant);
  }

  return {
    mutants,
    count: mutants.length,
    cap,
    duplicateCount,
    noOpCount,
    cappedCount,
    generatedCount: rawCandidates.length,
    generatedCountByType,
    includedCountByType,
    operatorVersions: operatorVersions()
  };
}
