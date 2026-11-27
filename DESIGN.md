# MutantLab design system

## Mode and intent

Operate mode. The interface is a dense engineering workbench for proof, comparison, and correction. It avoids marketing decoration and keeps execution status, evidence, diffs, and next actions visible.

## Typography

- Interface: platform system sans stack
- Code, source, test cases, diffs, hashes: platform monospace stack
- Scale: compact labels at 11 to 13 px, panel titles at 15 px, primary metrics at 30 px
- Titles use strong weight with tight spacing; controls use readable sentence case

## Color tokens

- Background: `#07100d`
- Raised surface: `#0c1a16`
- Inset surface: `#0a1512`
- Text: `#e9f5ef`
- Muted text: `#9db7ac`
- Border: `#244339`
- Strong border: `#386454`
- Accent: `#59e59c`
- Warning survivor state: `#ffba55`
- Timeout danger state: `#ff6f6f`
- Invalid state: `#b9a8ff`

Accent use is semantic. Green means the primary action, healthy worker state, or killed mutant evidence. Amber means survivor attention. Red means timeout. Purple means invalid input. There are no decorative glow shadows.

## Shape and spacing

- Radius: 14 px for large controls and panels, 16 px for inset code and status blocks
- Panel border: defined 1 px edge, no repeated diffuse elevation shadow
- Layout gap: 16 px inside the workspace grid
- Desktop grid: fixed-width evidence and input rail beside the execution and results rail
- Mobile: panels stack in reading order; dense tables scroll inside their own panel rather than forcing page overflow

## Motion

Motion is limited to a short progress bar transition and small control hover or focus transitions. `prefers-reduced-motion: reduce` removes nonessential transitions.

## Accessibility rules

- Native buttons, select, textareas, and table semantics
- Every control has a visible text label or accessible label
- Focus uses a 3 px green outline with 2 px offset
- Outcome information is never color-only: labels, text, counts, and table cells carry the state
- Touch and pointer targets are at least 42 px where practical
- Page-level horizontal overflow is forbidden at 1440, 1280, and 390 px

## Evidence hierarchy

1. Run status and progress
2. Mutation score and outcome counts
3. Coverage and denominator explanation
4. Source heat map
5. Survivor or defect table
6. Exact diff and deterministic killing-test analysis
7. Reproducibility hash and exports
