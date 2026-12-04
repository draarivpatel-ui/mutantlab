# MutantLab - Devpost Submission

## Elevator pitch

MutantLab shows whether a small JavaScript test suite catches real faults by injecting bounded mutations, running each mutant in a fresh browser worker, and turning survivors into deterministic test-writing hints. It is offline, static, and requires no key, account, or server-side execution.

## Links

- Live Demo: https://aariv.xyz/mutantlab/
- Repository: https://github.com/draarivpatel-ui/mutantlab

## 30-second judge demo script

| Time | Action | What judges should see |
| --- | --- | --- |
| 0:00-0:05 | Open the live demo and click **Run 30s Judge Demo** above the fold. | The button loads the **Auth and RBAC guard** showcase and starts the real mutation engine. The visible problem statement explains the coverage gap before any scrolling. |
| 0:05-0:12 | Watch the live proof card while workers execute. | It counts real baseline and mutant worker units. No score, survivor count, or verdict appears before the engine finishes. |
| 0:12-0:20 | Read the completed proof card. | It shows the measured mutation score with its denominator, surviving mutant count, 100 percent measured line coverage, the first surviving mutant, and the verdict `COVERAGE GAP CONFIRMED` when full coverage still leaves survivors. |
| 0:20-0:26 | Inspect the selected survivor in **Mutant results** and **Diff and killing-test analysis**. | Judges see the exact source replacement, operator, line, outcome, first-failure evidence where applicable, and a deterministic killing-test hint. |
| 0:26-0:30 | Close at **Deterministic report**. | The 64-character report hash is visible, with local JSON and standalone HTML export buttons. Invalid, timeout, and cancelled outcomes remain outside the score denominator. |

## Inspiration

A green test run can create false confidence. Student projects, hackathon prototypes, robotics utilities, and classroom assignments often execute the happy path but miss boundary, ordering, and negative-case faults. Mutation testing asks a stronger question than whether tests pass: when the program is wrong in a small controlled way, do the tests notice?

## What it does

- Loads four realistic preset suites: Auth and RBAC guard, Checkout discount and rounding engine, Rate limiter, and Path and URL security validator.
- Accepts pasted JavaScript source and a deliberately small literal-only test format.
- Generates bounded deterministic mutants with seven operators: arithmetic swap, comparison boundary, boolean inversion, literal perturbation, return replacement, condition deletion, and argument order trap.
- Runs the baseline once with line coverage instrumentation, then executes every mutant in a fresh disposable Web Worker with bounded concurrency, a readiness handshake, a job-started timeout clock, and cancellation.
- Classifies mutants as killed, survived, timeout, invalid, or cancelled, and excludes invalid, timeout, and cancelled mutants from the mutation score denominator.
- Shows exact diffs, first failing test evidence, a source heat map, baseline coverage, deterministic killing-test hints, and exportable JSON and standalone HTML reports.

## How we built it

MutantLab is a static HTML, CSS, and JavaScript application. It vendors Acorn 8.19.0 for parsing and uses no external runtime service. Source rewriting is derived from the Acorn AST so diffs preserve original formatting precisely. The test DSL parses literals instead of evaluating arbitrary test framework code. The runner isolates each mutant in a fresh module worker, while the parser and worker harness reject or remove network, timer, storage, messaging, reflection, prototype-chain escape, process-like, randomness, date, and DOM capabilities inside the documented teaching subset. Reports use canonical JSON and SHA-256, with explicit typed representations for non-finite numbers, negative zero, and bigint values.

## Challenges

The hardest product decision was to avoid pretending that a browser worker is an operating-system security boundary. MutantLab instead documents and implements educational browser isolation for a constrained teaching subset. The second challenge was determinism: mutant ordering, hashes, report canonicalization, timeout classification, cancellation, Unicode-safe serialization, and repeated logical runs all needed stable behavior. The third challenge was pedagogical clarity. Coverage, mutation score, survivor state, exact diffs, and test hints had to be visible without making the UI feel like a compiler terminal.

## Accomplishments

- Every preset reaches 100 percent measured coverable-line coverage while still leaving meaningful mutants alive, making the difference between coverage and fault detection visible.
- The mutation pipeline is deterministic from parsing through mutant generation, execution order, classification, report hashing, and export.
- Timeout, invalid, cancelled, killed, and survived outcomes are distinct rather than collapsed into a misleading single pass or fail state.
- The report format carries exact diffs, first-failure evidence, operator metadata, coverage, score-denominator definition, and a stable SHA-256 hash.
- The browser smoke coverage performs real pointer-driven runs across all four presets, verifies repeat logical-run report hashing, exports, cancellation, stale-result invalidation, keyboard focus behavior, loopback-only requests, and worker escape resistance.

## What we learned

Mutation testing is as much an explanation problem as an execution problem. A surviving mutant is useful only when the user can see what changed, why the current tests cannot distinguish it, and what shape the next test should take. We also learned that honest boundaries build trust: it is better to label a timeout, invalid mutant, or browser-isolation limit clearly than to hide it behind a green score.

## What's next

- Add guided lessons that let a user apply a suggested test and immediately rerun the surviving mutant.
- Expand the accepted JavaScript subset only where deterministic parsing and worker isolation can remain explicit.
- Add diff-before-and-after views for multi-line functions and richer coverage overlays.
- Explore accessibility improvements for dense result tables and heat-map interactions.

## AI-assistance disclosure

AI coding assistance was used during development, including Devin by Cognition for implementation, debugging, tests, documentation drafting, and local verification. The product itself does not call an AI API, does not require a key, and does not present AI-generated analysis as product output. Killing-test hints are deterministic rules based on the surviving mutant, its operator metadata, the diff, and the current tests. This is educational browser isolation, not an OS-level security sandbox, and the harness uses pristine intrinsic references captured before user code runs.

## Local verification

Exact test command:

```bash
npm test
```

Useful local workflow:

```bash
npm test
npm run check
npm run build
npm run serve
npm run smoke
```

`npm test` runs `node --test tests/*.test.mjs`. `npm run check` runs the repository hygiene scan. `npm run serve` starts the loopback static server, normally at `http://127.0.0.1:4173/`. `npm run smoke` is the opt-in headless Chrome browser check.
