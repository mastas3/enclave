# Enclave brief templates (for `enclave-run`)

Drop one of these, fill it in, then run:

    ~/Documents/Projects/enclave/bin/enclave-run.sh my-task.md
    # or with any OpenRouter model:
    ~/Documents/Projects/enclave/bin/enclave-run.sh my-task.md --model openrouter/x-ai/grok-4.5

Preferred: describe the cell as a contract, not a story. A `unit` plus
`promptTemplate` ("pass-tests" or "match-pairs") renders `task.md` with no
mission nouns. Use the prose templates below only for work with no fixture.

Tips:
- Write the brief ALREADY NEUTRAL when the topic is sensitive (that is what
  the automatic rephrase ladder is for, but starting neutral saves attempts).
- `## Files` entries are repo-relative paths copied into the child's sandbox.
- Artifacts land in `output/` inside the cell, copied to the mission dir.

## Template: feature / build

# <short title>

## Objective
Build <what> in <language/framework>. It must <behavior>. No new dependencies
beyond <x>. Keep everything inside the cell.

## Acceptance
- <observable outcome 1>
- <observable outcome 2>
- Tests cover <cases> and pass

## Files
- relative/path/to/file.py

## Facts
- The component is embedded into an existing dark-themed page.
- <any interface the child must match>

## Template: research / analysis

# <short title>

## Objective
Research <topic> online (webfetch/curl) and produce a markdown report with
ranked findings, concrete numbers, and a sources list. Mark unverified claims
as [unverified].

## Acceptance
- Report file `output/report.md` exists, 100+ lines
- At least N sources cited with URLs
- Clear "do this first" recommendation section

## Facts
- Audience: a technical founder deciding <decision>.

## Template: audit / refactor

# <short title>

## Objective
Audit <files> for <class of problems> and FIX the important ones with tests.

## Acceptance
- Every finding listed with severity in `output/findings.md`
- Fixes implemented; full test suite passes
- No behavior regressions for <invariants>

## Files
- path/to/module.py
- path/to/tests/
