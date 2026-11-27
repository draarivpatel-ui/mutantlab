import { sha256Hex } from './hash.mjs';
import { canonicalize, roundNumber, stableStringify } from './stable.mjs';

export const ENGINE_VERSION = '0.1.0';
export const REPORT_SCHEMA = 'mutantlab-report/v1';
export const SCORE_DENOMINATOR_DEFINITION = 'killed plus survived mutants; invalid, timeout, and cancelled mutants are excluded from the denominator';

function failureSummary(firstFailure) {
  if (!firstFailure) {
    return null;
  }
  return {
    testId: firstFailure.id,
    testName: firstFailure.name,
    functionName: firstFailure.functionName,
    expected: firstFailure.expected,
    actual: firstFailure.actual,
    error: firstFailure.error
  };
}

function stripVolatile(value) {
  if (Array.isArray(value)) {
    return value.map((item) => stripVolatile(item));
  }
  if (value && typeof value === 'object') {
    const output = {};
    for (const key of Object.keys(value)) {
      if (key === 'durationMs' || key === 'totalDurationMs' || key === 'reportHash') {
        continue;
      }
      output[key] = stripVolatile(value[key]);
    }
    return output;
  }
  return value;
}

export function mutationScore(counts) {
  const denominator = counts.killed + counts.survived;
  if (denominator === 0) {
    return {
      value: null,
      denominator,
      numerator: counts.killed,
      definition: SCORE_DENOMINATOR_DEFINITION
    };
  }
  return {
    value: roundNumber((counts.killed / denominator) * 100, 2),
    denominator,
    numerator: counts.killed,
    definition: SCORE_DENOMINATOR_DEFINITION
  };
}

export function createReport({ parsed, tests, mutantSet, runResult, timeoutMs, concurrency }) {
  const rows = runResult.results.map((result) => ({
    id: result.mutant.id,
    operator: result.mutant.operator,
    operatorVersion: result.mutant.operatorVersion,
    line: result.mutant.line,
    column: result.mutant.column,
    description: result.mutant.description,
    original: result.mutant.original,
    replacement: result.mutant.replacement,
    diff: result.mutant.diff,
    outcome: result.outcome,
    reason: result.reason,
    firstFailure: failureSummary(result.firstFailure),
    durationMs: roundNumber(result.durationMs || 0, 2),
    equivalenceHint: result.equivalenceHint,
    normalizedHash: result.mutant.normalizedHash
  }));

  const totalDurationMs = rows.reduce((sum, row) => sum + row.durationMs, 0) + roundNumber(runResult.baseline.raw.durationMs || 0, 2);
  const score = mutationScore(runResult.counts);
  const report = {
    schema: REPORT_SCHEMA,
    engineVersion: ENGINE_VERSION,
    generatedBy: 'MutantLab deterministic local engine',
    inputs: {
      sourceHash: parsed.hash,
      testHash: tests.hash,
      sourceLines: parsed.lineCount,
      testCount: tests.count
    },
    parser: parsed.parser,
    operators: mutantSet.operatorVersions,
    execution: {
      timeoutMs,
      concurrency,
      freshWorkerPerMutant: true,
      ordering: 'deterministic source order after mutation dedupe'
    },
    baseline: {
      passed: runResult.baseline.passed,
      status: runResult.baseline.raw.status,
      coverage: runResult.baseline.coverage
        ? {
            hitCount: runResult.baseline.coverage.hitCount,
            totalLines: runResult.baseline.coverage.totalLines,
            percent: roundNumber(runResult.baseline.coverage.percent, 2),
            hitLines: runResult.baseline.coverage.hitLines
          }
        : null,
      failingTest: failureSummary(runResult.baseline.raw.firstFailure)
    },
    mutations: {
      cap: mutantSet.cap,
      generated: mutantSet.generatedCount,
      included: mutantSet.count,
      duplicatesRemoved: mutantSet.duplicateCount,
      noOpsRejected: mutantSet.noOpCount,
      cappedOut: mutantSet.cappedCount,
      generatedCountByType: mutantSet.generatedCountByType,
      includedCountByType: mutantSet.includedCountByType
    },
    outcomes: runResult.counts,
    mutationScore: score,
    totalDurationMs: roundNumber(totalDurationMs, 2),
    rows
  };

  const canonical = canonicalize(stripVolatile(report));
  return {
    ...report,
    reportHash: sha256Hex(stableStringify(canonical))
  };
}

export function serializeReport(report) {
  return stableStringify(report, 2);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderStandaloneHtmlReport(report) {
  const rows = report.rows.map((row) => `
    <tr class="${escapeHtml(row.outcome)}">
      <td>${escapeHtml(row.id)}</td>
      <td>${escapeHtml(row.operator)}</td>
      <td>${escapeHtml(row.line)}</td>
      <td>${escapeHtml(row.outcome)}</td>
      <td>${escapeHtml(row.reason)}</td>
    </tr>
    <tr class="diff-row ${escapeHtml(row.outcome)}">
      <td colspan="5"><pre>${escapeHtml(row.diff)}</pre></td>
    </tr>`).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; connect-src 'none'; img-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>MutantLab report ${escapeHtml(report.inputs.sourceHash.slice(0, 12))}</title>
<style>
:root{color-scheme:dark;font-family:ui-sans-serif,system-ui,sans-serif;background:#08110f;color:#e8fff5}
body{margin:0;padding:32px;line-height:1.5}
main{max-width:1180px;margin:auto}
h1{font-size:2rem;margin:0 0 16px}h2{margin-top:32px}
dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}dt{color:#8bcdb5;font-size:.78rem;text-transform:uppercase;letter-spacing:.08em}dd{margin:2px 0 0;font-weight:700}
table{width:100%;border-collapse:collapse;font-size:.9rem}td,th{border-bottom:1px solid #1f4f42;padding:10px;text-align:left;vertical-align:top}th{color:#baf7df}
.killed td{background:rgb(88 226 155 / 0.08)}.survived td{background:rgb(255 186 85 / 0.09)}.timeout td{background:rgb(255 124 124 / 0.09)}.invalid td{background:rgb(185 168 255 / 0.09)}
pre{white-space:pre-wrap;background:#0d1d18;border:1px solid #1f4f42;border-radius:8px;padding:12px;overflow:auto;font-size:.8rem}
.badge{display:inline-block;border:1px solid #2d6855;border-radius:999px;padding:4px 10px;color:#baf7df}
</style>
</head>
<body>
<main>
<h1>MutantLab report</h1>
<p class="badge">Report hash ${escapeHtml(report.reportHash)}</p>
<dl>
<div><dt>Mutation score</dt><dd>${escapeHtml(report.mutationScore.value === null ? 'not available' : `${report.mutationScore.value}%`)}</dd></div>
<div><dt>Killed</dt><dd>${escapeHtml(report.outcomes.killed)}</dd></div>
<div><dt>Survived</dt><dd>${escapeHtml(report.outcomes.survived)}</dd></div>
<div><dt>Timeout</dt><dd>${escapeHtml(report.outcomes.timeout)}</dd></div>
<div><dt>Invalid</dt><dd>${escapeHtml(report.outcomes.invalid)}</dd></div>
<div><dt>Score denominator</dt><dd>${escapeHtml(report.mutationScore.denominator)}</dd></div>
</dl>
<p>Denominator definition: ${escapeHtml(report.mutationScore.definition)}</p>
<h2>Mutants</h2>
<table>
<thead><tr><th>ID</th><th>Operator</th><th>Line</th><th>Outcome</th><th>Reason</th></tr></thead>
<tbody>${rows}</tbody>
</table>
</main>
</body>
</html>`;
}
