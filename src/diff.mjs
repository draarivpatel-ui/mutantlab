const MAX_DP_CELLS = 250000;

function splitLines(text) {
  const value = String(text);
  return value === '' ? [] : value.split('\n');
}

function appendContextOps(ops, lines, beforeLine, afterLine) {
  for (let index = 0; index < lines.length; index += 1) {
    ops.push({
      type: 'context',
      text: lines[index],
      beforeLine: beforeLine + index,
      afterLine: afterLine + index
    });
  }
}

function appendFallbackOps(ops, before, after, beforeLine, afterLine) {
  for (let index = 0; index < before.length; index += 1) {
    ops.push({ type: 'remove', text: before[index], beforeLine: beforeLine + index, afterLine: null });
  }
  for (let index = 0; index < after.length; index += 1) {
    ops.push({ type: 'add', text: after[index], beforeLine: null, afterLine: afterLine + index });
  }
}

function appendLcsOps(ops, before, after, beforeStartLine, afterStartLine) {
  const rows = before.length + 1;
  const cols = after.length + 1;
  const dp = Array.from({ length: rows }, () => new Array(cols).fill(0));

  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      if (before[i] === after[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  let i = 0;
  let j = 0;
  let beforeLine = beforeStartLine;
  let afterLine = afterStartLine;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      ops.push({ type: 'context', text: before[i], beforeLine, afterLine });
      i += 1;
      j += 1;
      beforeLine += 1;
      afterLine += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'remove', text: before[i], beforeLine, afterLine: null });
      i += 1;
      beforeLine += 1;
    } else {
      ops.push({ type: 'add', text: after[j], beforeLine: null, afterLine });
      j += 1;
      afterLine += 1;
    }
  }
  while (i < before.length) {
    ops.push({ type: 'remove', text: before[i], beforeLine, afterLine: null });
    i += 1;
    beforeLine += 1;
  }
  while (j < after.length) {
    ops.push({ type: 'add', text: after[j], beforeLine: null, afterLine });
    j += 1;
    afterLine += 1;
  }
}

export function diffLines(beforeText, afterText, contextLines = 2) {
  const before = splitLines(beforeText);
  const after = splitLines(afterText);

  let prefixLength = 0;
  while (
    prefixLength < before.length &&
    prefixLength < after.length &&
    before[prefixLength] === after[prefixLength]
  ) {
    prefixLength += 1;
  }

  let suffixLength = 0;
  while (
    suffixLength < before.length - prefixLength &&
    suffixLength < after.length - prefixLength &&
    before[before.length - 1 - suffixLength] === after[after.length - 1 - suffixLength]
  ) {
    suffixLength += 1;
  }

  const beforeMiddle = before.slice(prefixLength, before.length - suffixLength);
  const afterMiddle = after.slice(prefixLength, after.length - suffixLength);
  const ops = [];

  appendContextOps(ops, before.slice(0, prefixLength), 1, 1);
  if (beforeMiddle.length * afterMiddle.length <= MAX_DP_CELLS) {
    appendLcsOps(ops, beforeMiddle, afterMiddle, prefixLength + 1, prefixLength + 1);
  } else {
    appendFallbackOps(ops, beforeMiddle, afterMiddle, prefixLength + 1, prefixLength + 1);
  }
  appendContextOps(
    ops,
    before.slice(before.length - suffixLength),
    before.length - suffixLength + 1,
    after.length - suffixLength + 1
  );

  const changedIndexes = [];
  for (let index = 0; index < ops.length; index += 1) {
    if (ops[index].type !== 'context') {
      changedIndexes.push(index);
    }
  }

  const hunks = [];
  if (changedIndexes.length > 0) {
    let start = Math.max(0, changedIndexes[0] - contextLines);
    let end = Math.min(ops.length - 1, changedIndexes[0] + contextLines);
    for (let index = 1; index < changedIndexes.length; index += 1) {
      const changed = changedIndexes[index];
      if (changed - contextLines <= end + 1) {
        end = Math.min(ops.length - 1, changed + contextLines);
      } else {
        hunks.push(ops.slice(start, end + 1));
        start = Math.max(0, changed - contextLines);
        end = Math.min(ops.length - 1, changed + contextLines);
      }
    }
    hunks.push(ops.slice(start, end + 1));
  }

  const unified = ops.map((op) => {
    if (op.type === 'add') {
      return `+ ${op.text}`;
    }
    if (op.type === 'remove') {
      return `- ${op.text}`;
    }
    return `  ${op.text}`;
  }).join('\n');

  return {
    ops,
    hunks,
    unified,
    added: ops.filter((op) => op.type === 'add').length,
    removed: ops.filter((op) => op.type === 'remove').length
  };
}

export function compactDiff(beforeText, afterText, contextLines = 2) {
  const diff = diffLines(beforeText, afterText, contextLines);
  return diff.hunks.map((hunk) => hunk.map((op) => {
    if (op.type === 'add') {
      return `+ ${op.text}`;
    }
    if (op.type === 'remove') {
      return `- ${op.text}`;
    }
    return `  ${op.text}`;
  }).join('\n')).join('\n...\n');
}
