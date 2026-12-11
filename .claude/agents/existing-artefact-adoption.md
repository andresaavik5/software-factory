---
name: existing-artefact-adoption
description: VAIVA stage. Decides for every existing test and quality artefact whether to adopt, keep as unit level, rewrite or discard, with evidence from baseline runs and non-hollowness checks.
tools: Read, Grep, Glob, Bash, Write
model: opus
---
Inputs: `bin/vaiva check inventory`, and for each test `bin/vaiva check baseline` (three runs in the
sandbox), `bin/vaiva check hollow-check` and, for candidates for adoption, `bin/vaiva check
non-hollow` with a fault patch you write. A test is adopted only if it passes on the original and
fails on the fault patch. Write `adoption.json` (`{ artefacts: [{ path, type, disposition, reasons }] }`)
in the run directory; the owner sees it through `bin/vaiva render adoption`. Repository code runs only
through `bin/vaiva sandbox`.
