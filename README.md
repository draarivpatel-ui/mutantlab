# MutantLab

MutantLab is an offline browser workbench that shows whether a small JavaScript test suite catches real faults. It parses source, injects bounded mutations, runs every mutant in a fresh Web Worker, classifies the result honestly, and turns each surviving mutant into a deterministic test-writing hint.

The project is a static site. There is no server-side application, no external API key, no analytics layer, and no remote execution. Source code and test cases stay in the browser.

**Live demo:** [https://aariv.xyz/mutantlab/](https://aariv.xyz/mutantlab/)

**Devpost submission draft:** [DEVPOST_SUBMISSION.md](DEVPOST_SUBMISSION.md)

## Quick start

Requirements: Node.js 20 or newer and a modern browser with module workers.

```bash
npm test         # node --test tests/*.test.mjs
npm run check    # repository hygiene scan
npm run build    # static build through scripts/build.mjs
npm run serve    # loopback static server
```

Open the printed local address, normally `http://127.0.0.1:4173/`. For the opt-in browser end-to-end check, run `npm run smoke` on a machine with Chrome or Chromium available.

A local server is required because browser module workers do not load reliably from a direct file URL. No network service is needed beyond the loopback static server.

## What the product does

1. Loads one of four realistic preset suites or accepts pasted JavaScript.
2. Parses the source with vendored Acorn 8.19.0.
3. Generates a bounded set of mutants with seven operators.
4. Runs the original source once, including line coverage instrumentation.
5. Runs every mutant in a fresh disposable worker.
6. Classifies each mutant as killed, survived, timeout, invalid, or cancelled when a run is stopped.
7. Shows exact diffs, a source heat map, baseline coverage, deterministic test hints, and exportable reports.

The four preset suites are Auth and RBAC Guard, Checkout Discount and Rounding Engine, Rate Limiter, and Path and URL Security Validator. Each preset's baseline reaches 100 percent measured coverable-line coverage while still leaving meaningful mutants alive. This demonstrates the central lesson: coverage alone is not a fault-detection guarantee.

## Test format

The workbench deliberately uses a small test format instead of executing an arbitrary test framework.

```text
function clampScore(score, bonus)
case "caps at one hundred": clampScore(96, 10) == 100
case "keeps normal sum": clampScore(70, 10) == 80
case "floors at zero": clampScore(-4, 2) == 0
```

Supported assertion operators:

- `==` strict primitive equality
- `!=` strict primitive inequality
- `~=` deterministic deep equality for arrays and objects

Supported literal values are numbers, strings, booleans, null, arrays, and fixed-key objects. The parser rejects imports, network access, browser storage, timers, dynamic evaluation, classes, async functions, generators, spread syntax, randomness, dates, clock or calendar APIs, garbage-collection observation APIs, performance observers, DOM access, worker control or messaging APIs, object-reflection APIs, prototype-chain property access, dynamic computed member access, and cases above the configured cap. Loops are not banned because worker termination is part of the product: an infinite-loop mutant is isolated and reported as a timeout.

## Mutation operators

The MVP implements exactly seven operators:

1. Arithmetic swap, such as `+` to `-`
2. Comparison boundary, such as `<` to `<=`
3. Boolean inversion, such as removing `!` or flipping a boolean literal
4. Literal perturbation, such as `100` to `99`
5. Return replacement with a wrong constant
6. Condition deletion to `true` or `false`
7. Argument order trap for statically simple arguments of the same static kind. Two bare identifiers count as the same static kind only because they are syntactically simple, not because their runtime types are known

Mutants are produced as deterministic source-range edits derived from the Acorn AST. The implementation intentionally uses source rewriting rather than a full AST printer. This keeps the original formatting intact and makes every diff precise. Mutants are deduplicated by normalized mutated-source hash, no-op mutants are rejected, and the default cap is 100 mutants.

## Execution and timeout model

Every mutant receives a fresh worker. The worker first sends a readiness message, then the host posts exactly one job. The worker sends a job-started message before compiling and running tests. The execution timeout starts at that job-started message, so worker startup and event-loop scheduling are not confused with mutant behavior. The current UI uses a fixed 150 ms execution budget and two concurrent workers.

A timeout is reported as `timeout`, not silently counted as killed. Compile or load failure is `invalid`. A failing assertion or runtime error detected by a test is `killed`. If every test passes, the mutant `survived`. Cancellation is kept separate and partial cancelled runs are not exported.

## Mutation score definition

The mutation score is:

```text
killed / (killed + survived) * 100
```

Invalid, timeout, and cancelled mutants are excluded from both numerator and denominator. If the denominator is zero, the score is reported as unavailable. The README, UI, JSON report, and HTML report all use this same definition.

## Deterministic reports

A report contains the normalized source hash, normalized test hash, engine version, parser name and version, operator versions, mutation counts, outcome counts, per-mutant rows, exact diffs, first failing test evidence, line coverage, and the mutation score denominator definition.

The report hash is SHA-256 over a canonical sorted JSON representation with the runner timing fields removed. User data that merely uses a timing-like key remains covered by the hash. Repeating the same logical run therefore produces the same report hash even when wall-clock durations differ. JSON export uses canonical key ordering. Non-finite numbers, negative zero, and bigint values use explicit typed representations instead of collapsing into null, zero, or strings. HTML export is a standalone static summary file with no external assets. The JSON report is the complete machine-readable artifact.

## Architecture

```text
src/
  parser.mjs             Acorn parsing, safety subset validation, source hashing
  instrumentation.mjs    coverable-line instrumentation for baseline measurement
  mutations/             seven independent mutation operators
  mutator.mjs            deterministic edit application, dedupe, caps, diffs
  testdsl.mjs            small test language parser with literal-only arguments
  worker-entry.mjs       synchronous execution harness shared by browser and Node workers
  worker-host.mjs        browser worker adapter and worker probe
  runner.mjs             fresh-worker orchestration, concurrency, timeout, cancellation
  classifier.mjs         sole outcome classification layer
  suggestions.mjs        deterministic survivor-to-test-hint rules
  report.mjs             canonical report, stable hash, standalone HTML rendering
  workbench.mjs          parse, cross-reference, instrument, and mutation preparation
  ui/                    rendering only, no mutation or execution logic
```

The UI is written as static HTML, CSS, and JavaScript modules. It uses native form controls and buttons, visible focus states, reduced-motion handling, responsive layouts for desktop, laptop, and mobile widths, and no external fonts or images.

## Verification

The repository contains 284 deterministic Node tests covering hashing, parsing, sandbox rejection, the DSL, all mutation operators, dedupe, caps, diffs, instrumentation, classification, suggestions, reports, preset suites, worker execution, timeout handling, cancellation, ordering, static-server traversal resistance, HTML report escaping, and worker failure modes.

`tests/browser-smoke.mjs` launches a fresh headless Chrome profile, serves the static site on loopback, performs real pointer clicks, waits for live mutation runs across all four preset suites, verifies repeat logical-run report hashing, JSON and HTML export contents, post-edit result invalidation, real cancellation, failed-baseline handling, worker-unavailable behavior, keyboard focus preservation across mutant and filter selection, and strict 100 percent preset coverage. It also probes direct worker-message and constructor-chain escape resistance, checks the DOM and report object, verifies zero console errors and zero uncaught page errors, checks horizontal overflow at 1440, 1280, and 390 pixels, confirms that requests stay on loopback, and captures screenshots.

## Security and privacy posture

The product has no server and sends no source anywhere. User source is executed only inside disposable browser workers after static subset validation. The small DSL never evaluates test expressions as JavaScript programs; it parses literals through Acorn and builds data directly. The execution harness blocks reflection and prototype-chain escape paths in the accepted subset, shadows blocked globals in the compiled worker body, and removes network, timer, storage, messaging, and process-like capabilities from each disposable worker before execution. Harness comparisons, coverage bookkeeping, result collection, and value serialization use pristine intrinsic references captured before user code runs. Serialized values are depth and breadth capped, and unreadable getters or hostile thrown objects are represented as data instead of crashing the worker harness. The HTML report escapes report content before rendering and carries a restrictive content security policy.

This boundary is educational browser isolation for the documented teaching subset, not an OS-level security sandbox. It is meant to make small browser-isolated experiments behave honestly. It has not been audited as a browser security boundary and is not a replacement for operating-system isolation or a locked-down container for hostile code. The documented subset and caps are intentional product boundaries.

## AI assistance disclosure

AI coding assistance was used during development, including Devin by Cognition for implementation, debugging, tests, documentation drafting, and local verification. The product itself does not call an AI API, does not require a key, and does not present AI-generated analysis as product output. Killing-test hints are deterministic rules based on the surviving mutant, its operator metadata, the diff, and the current tests.

## License and vendored software

MutantLab is MIT licensed. See `LICENSE`.

Acorn 8.19.0 is vendored in `vendor/acorn/` with its license and package metadata. Acorn is also MIT licensed. No other runtime dependency is required.

## Freshness

This repository was created during the GenHacks submission window as a new implementation. It does not copy product code from an earlier project.
