# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated: plain static HTML, CSS, and JavaScript modules with a vendored parser. Assumed from the explicit build brief because this is an autonomous implementation lane with no interview channel.

## Users

Student developers, hackathon teams, robotics teams, and beginners learning whether their JavaScript tests catch real faults. Judges evaluating the project are a secondary audience.

## Product Purpose

MutantLab shows whether a small JavaScript test suite can catch controlled faults. It parses source, creates bounded mutants, runs each mutant in a fresh browser worker, classifies the result honestly, and turns surviving mutants into deterministic test-writing hints.

## Positioning

Unlike passive code review or a pass/fail test runner, MutantLab actively injects small source faults and measures whether the user's tests notice them. Source code stays in the browser and no server or external AI service is required.

## Operating Context

The product is a static offline-first browser workbench. It is demonstrated through realistic preset suites, then exported as deterministic JSON or standalone HTML reports. The competition context requires visible correctness, reproducibility, keyboard access, mobile readability, and clear AI-development disclosure.

## Capabilities and Constraints

Confirmed constraints: no server, no external API key, no network service beyond the same-origin loopback or static host, no arbitrary test framework execution, no personal data, no generated artwork, bounded mutants, deterministic output, fresh worker per mutant, worker capability lockdown, reflection and prototype-chain rejection, timeout classification, exact diff display, and a small readable test format.

Open decisions: deployment host and public repository URL are outside this local implementation lane.

## Evidence on Hand

Synthetic sample programs only. There are no users, classroom trials, adoption claims, or impact measurements. Future copy must not fabricate them.

## Product Principles

1. Every displayed result must come from a real execution or a deterministic static analysis.
2. A confusing result is worse than a narrow result.
3. Test quality is the hero, not mutation jargon.
4. Honest failure states are part of the product.
5. The interface is an operate-mode studio: precision, scanability, and keyboard reach before decoration.

## Accessibility & Inclusion

Keyboard operation, visible focus, high contrast, reduced-motion support, readable mobile layout, and native controls are required.
