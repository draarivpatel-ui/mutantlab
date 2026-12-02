# Devpost submission copy draft

This copy is a draft for the entrant to review, edit into their own words, and paste into Devpost. Do not submit claims that cannot be demonstrated in the linked repository and video.

## Project name

MutantLab

Live demo: `https://aariv.xyz/mutantlab/`

## Elevator pitch

MutantLab shows whether tests catch real bugs by injecting controlled faults into small JavaScript programs, running every fault safely in the browser, and turning each surviving mutant into the next test a student should write.

## Inspiration

A green test run can create false confidence. Student projects, hackathon prototypes, robotics utilities, and classroom assignments often have tests that execute the happy path but miss boundary, ordering, and negative-case faults. Mutation testing answers a stronger question than "do the tests pass?" It asks "when the code is wrong in a small controlled way, do the tests notice?"

## What it does

MutantLab is an offline browser workbench. A user selects a realistic preset suite or pastes a small JavaScript module and readable test cases. The app parses the source, creates bounded mutants, runs every mutant in a fresh Web Worker, and classifies each result as killed, survived, timeout, invalid, or cancelled.

The interface shows the mutation score, worker status, baseline line coverage, a source heat map, exact diffs, first failing test evidence, and deterministic killing-test hints. JSON reports and standalone HTML summary reports can be exported locally.

The built-in lessons include an Auth and RBAC guard, a checkout discount and rounding engine, a rate limiter, and a path security validator. In each preset, the baseline suite reaches 100 percent measured coverable-line coverage, yet sneaky mutants still survive. That makes the central lesson visible in seconds: line coverage is not the same as fault detection.

## How it was built

The project is a static HTML, CSS, and JavaScript application. It vendors Acorn 8.19.0 for parsing. Seven deterministic mutation operators generate source-range edits: arithmetic swap, comparison boundary, boolean inversion, literal perturbation, return replacement, condition deletion, and argument order trap. The argument-order trap uses statically simple arguments of the same static kind. Two bare identifiers are treated as syntactically simple, not as proof that their runtime types match.

A small literal-only test format avoids executing an arbitrary test framework. The runner uses a fresh module worker per mutant, a readiness handshake, a job-started timestamp, exact timeout handling, bounded concurrency, cancellation, and deterministic result ordering. Reports use canonical JSON and SHA-256. Runner timing fields are excluded from the report hash so identical logical runs produce identical hashes, while user data with timing-like keys remains covered. Non-finite numbers, negative zero, and bigint values have explicit typed representations.

The repository contains 284 Node tests plus a fresh-profile headless Chrome smoke test that performs real pointer clicks, verifies live mutation runs for all four preset suites in the DOM, repeat logical-run report hashing, JSON and HTML export contents, post-edit result invalidation, real cancellation, failed-baseline handling, worker-unavailable behavior, and keyboard focus preservation. It also probes worker-message and constructor-chain escape resistance, checks console and page errors, verifies loopback-only requests, captures responsive screenshots, and checks horizontal overflow.

## What makes it creative

Most beginner testing tools stop at pass or fail. MutantLab turns testing into an experiment: the app deliberately breaks the program in small ways and asks whether the user's tests are strong enough to catch the difference. The heat map and survivor table make an invisible quality problem concrete without requiring a server, account, key, or external AI service.

## Impact

MutantLab is designed for student developers, hackathon teams, robotics teams, and learners who want evidence that their tests catch faults. The demonstrated impact is local and measurable: the product computes killed and survived mutant counts, timeout and invalid counts, mutation score, line coverage, exact surviving diffs, and deterministic test-writing hints. It does not claim classroom adoption, user counts, partnerships, or outcomes that have not happened.

## Privacy and safety

Source code never leaves the browser. There is no server-side application, analytics layer, external API key, or remote execution. Dangerous platform capabilities, reflection escape paths, and prototype-chain access are statically rejected in the teaching subset, then network, timer, storage, messaging, and process-like capabilities are removed inside each disposable worker. Harness comparisons, coverage bookkeeping, result collection, and value serialization use pristine intrinsic references captured before user code runs. This is educational browser isolation for the documented teaching subset, not an OS-level security sandbox. It has not been audited as a browser security boundary and does not replace operating-system isolation of hostile code. Timeout and invalid mutants are labeled honestly instead of being hidden or counted as killed.

## AI tool disclosure required by the rules

AI coding assistance was used during development, including Devin by Cognition for implementation, debugging, automated tests, documentation drafting, and local verification. The submitted product does not use AI at runtime, does not call an AI API, and does not require any key. Killing-test hints are deterministic static rules derived from the surviving mutant, operator metadata, diff, and current tests.

Open-source software used: Acorn 8.19.0, MIT licensed and vendored with its license. No external images, fonts, templates, or generated artwork are used.

## Video proof plan

The video should show, in order: a passing preset suite, one mutation run, surviving mutants in the heat map and table, the exact diff for a survivor, a generated killing-test hint, timeout behavior on hostile input, and the stable report hash. Every claim should be visible on screen as it is said.
