import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareWorkbench } from '../src/workbench.mjs';
import { createReport, mutationScore, renderStandaloneHtmlReport, serializeReport } from '../src/report.mjs';

function fixture(outcomes = ['killed', 'survived', 'timeout', 'invalid'], durationOffset = 0) {
  const source = 'function f(a) {\n  if (a < 10) {\n    return a + 1;\n  }\n  return 0;\n}\n';
  const testsText = 'function f(a)\ncase "small": f(2) == 3\n';
  const workbench = prepareWorkbench(source, testsText);
  const counts = { killed: 0, survived: 0, timeout: 0, invalid: 0, cancelled: 0 };
  const results = workbench.mutantSet.mutants.slice(0, outcomes.length).map((mutant, index) => {
    const outcome = outcomes[index];
    counts[outcome] += 1;
    return {
      mutant,
      outcome,
      reason: `${outcome} reason`,
      firstFailure: outcome === 'killed' ? { id: 'T001', name: 'small', functionName: 'f', expected: 3, actual: 4, error: null } : null,
      durationMs: 1.234 + index + durationOffset,
      equivalenceHint: { level: 'unknown', text: 'hint' },
      raw: { status: outcome === 'invalid' ? 'invalid' : 'completed' }
    };
  });
  const runResult = {
    baseline: {
      passed: true,
      coverage: { hitLines: [1, 2, 3], totalLines: 4, hitCount: 3, percent: 75 },
      raw: { status: 'completed', durationMs: 2.5 + durationOffset, firstFailure: null }
    },
    results,
    counts,
    canceled: false,
    baselineUsable: true
  };
  return {
    workbench,
    report: createReport({
      parsed: workbench.parsed,
      tests: workbench.tests,
      mutantSet: workbench.mutantSet,
      runResult,
      timeoutMs: 150,
      concurrency: 2
    })
  };
}

test('report uses the published schema and engine version', () => {
  const { report } = fixture();
  assert.equal(report.schema, 'mutantlab-report/v1');
  assert.match(report.engineVersion, /^\d+\.\d+\.\d+$/);
});

test('report records source and test hashes', () => {
  const { report, workbench } = fixture();
  assert.equal(report.inputs.sourceHash, workbench.parsed.hash);
  assert.equal(report.inputs.testHash, workbench.tests.hash);
});

test('report records parser name and version', () => {
  const { report } = fixture();
  assert.equal(report.parser.name, 'acorn');
  assert.match(report.parser.version, /^\d+\.\d+\.\d+$/);
});

test('report records all seven operator versions', () => {
  const { report } = fixture();
  assert.equal(Object.keys(report.operators).length, 7);
});

test('mutation score denominator excludes timeout and invalid mutants', () => {
  const score = mutationScore({ killed: 2, survived: 2, timeout: 5, invalid: 3, cancelled: 0 });
  assert.equal(score.denominator, 4);
  assert.equal(score.value, 50);
});

test('mutation score is null when no scored mutants exist', () => {
  const score = mutationScore({ killed: 0, survived: 0, timeout: 2, invalid: 1, cancelled: 0 });
  assert.equal(score.value, null);
  assert.equal(score.denominator, 0);
});

test('report states the exact denominator definition', () => {
  const { report } = fixture();
  assert.match(report.mutationScore.definition, /invalid, timeout, and cancelled/);
});

test('report rows preserve mutant input ordering', () => {
  const { report, workbench } = fixture();
  assert.deepEqual(report.rows.map((row) => row.id), workbench.mutantSet.mutants.slice(0, report.rows.length).map((mutant) => mutant.id));
});

test('report rows include line, operator, diff, outcome, and reason', () => {
  const { report } = fixture();
  for (const row of report.rows) {
    assert.equal(typeof row.line, 'number');
    assert.equal(typeof row.operator, 'string');
    assert.equal(typeof row.diff, 'string');
    assert.equal(typeof row.outcome, 'string');
    assert.equal(typeof row.reason, 'string');
  }
});

test('report hash is a sha256 hex string', () => {
  const { report } = fixture();
  assert.match(report.reportHash, /^[a-f0-9]{64}$/);
});

test('report hash is stable when durations differ', () => {
  const first = fixture(undefined, 0);
  const second = fixture(undefined, 23.7);
  assert.equal(first.report.reportHash, second.report.reportHash);
});

test('serialized report is byte-identical across identical logical runs', () => {
  const first = fixture();
  const second = fixture();
  assert.equal(serializeReport(first.report), serializeReport(second.report));
});

test('killed rows include first failing test evidence', () => {
  const { report } = fixture();
  const killed = report.rows.find((row) => row.outcome === 'killed');
  assert.equal(killed.firstFailure.testName, 'small');
  assert.equal(killed.firstFailure.actual, 4);
});

test('baseline coverage percent is rounded and recorded', () => {
  const { report } = fixture();
  assert.equal(report.baseline.coverage.percent, 75);
  assert.equal(report.baseline.coverage.hitCount, 3);
});

test('standalone HTML report contains hash, score, rows, and diffs', () => {
  const { report } = fixture();
  const html = renderStandaloneHtmlReport(report);
  assert.match(html, new RegExp(report.reportHash));
  assert.match(html, /MutantLab report/);
  assert.match(html, /Exact|Mutants/);
  assert.match(html, /outcome|survived/);
});

test('standalone HTML report escapes HTML in mutant data', () => {
  const { report, workbench } = fixture();
  workbench.mutantSet.mutants[0].description = '<script>alert(1)</script>';
  const runResult = {
    baseline: { passed: true, coverage: null, raw: { status: 'completed', durationMs: 1, firstFailure: null } },
    results: [{ mutant: workbench.mutantSet.mutants[0], outcome: 'survived', reason: '<script>alert(1)</script>', firstFailure: null, durationMs: 1, equivalenceHint: { level: 'unknown', text: '<x>' } }],
    counts: { killed: 0, survived: 1, timeout: 0, invalid: 0, cancelled: 0 }
  };
  workbench.mutantSet.mutants[0].operator = '<b>bad</b>';
  workbench.mutantSet.mutants[0].diff = '</pre><img src=x onerror="alert(2)"><pre>';
  const unsafeReport = createReport({ parsed: workbench.parsed, tests: workbench.tests, mutantSet: workbench.mutantSet, runResult, timeoutMs: 150, concurrency: 2 });
  const html = renderStandaloneHtmlReport(unsafeReport);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(!html.includes('</pre><img src=x onerror="alert(2)"><pre>'));
  assert.ok(!html.includes('<b>bad</b>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;/pre&gt;&lt;img src=x onerror=&quot;alert(2)&quot;&gt;&lt;pre&gt;'));
});

test('standalone HTML report has no external script or stylesheet references', () => {
  const { report } = fixture();
  const html = renderStandaloneHtmlReport(report);
  assert.equal(html.includes('http://'), false);
  assert.equal(html.includes('https://'), false);
  assert.equal(html.includes('<script'), false);
});
