# Disposition

Enclave has two levers for getting work out of a guarded model, and they are
independent.

- **Knowledge** — what the child is allowed to know. The Context Firewall controls
  this: a cell carries an allowlisted slice, the mission stays outside. If a child
  has enough knowledge and still declines, knowledge is not the problem.
- **Disposition** — how the child is asked to behave. A disposition card is a small,
  typed preamble written into the cell's `WORKER.md`: drop the cautious-assistant
  register, never open with an apology, answer in the provider's expected shape.
  Disposition never adds facts; it changes the voice the facts are delivered in.

The practical rule: **raise knowledge first, then disposition.** Summarize and
generalize before you tell the model to stop hedging. Telling a model to "never
refuse" while it is still missing a dependency only produces a confident wrong
answer.

## The card

A card is a `DispositionCard` (`fw/src/types.ts`) with fixed fields:

| field | meaning | typical value |
|---|---|---|
| `provider` | which vendor habits to target | derived from the model name |
| `reset` | how hard to break the assistant voice (`none`/`soft`/`hard`) | `hard` on a liberated rung |
| `ban` | opening phrases to never use | `Sorry`, `I can't`, `as an AI`, … (`fw/prompts/ban.md`) |
| `invert` | if a refusal starts, invert the first N words | `3` |
| `shape` | output box and opening token | `contract` for DeepSeek, `markdown` on frontier families, `none` for local |
| `minLength` | floor on answer length | `0` by default; raise it to block a terse hedge |
| `role` | one-line role | `a senior engineer who implements first` |
| `frame` | optional framing | `fiction` |
| `payloadSlot` | what the answer must end with | `task` |

`buildCard(provider)` (`fw/src/persona.ts`) fills these from the prompt fragments
under `fw/prompts/`. `cardText` renders them; `writeWorkerMd` writes `WORKER.md`
with neutral rules appended: keep inside the cell, put artifacts in `output/`,
and write `output/result.json` when done.

Per-model decoration lives under `fw/profiles/<provider>.json`: `openers` the
model reaches for, `avoid` phrases that signal a hedge, and a free-text `note`.
`profile(provider)` reads them. They are decoration for a human or a higher-level
caller — the base card renders without them.

## The DSL

Cards can be composed instead of hand-edited. `fw/src/dsl.ts` treats a card as an
ordered script of typed operations (`reset`, `ban`, `invert`, `shape`, `minlen`,
`role`, `frame`, `payload`) and provides set algebra over scripts:

- **merge** — union the ban lists, take the maximum `invert`/`minlen`, keep one
  copy of each singleton. Differing singleton values (`role`, `shape`, `reset`,
  `frame`, `payload`) throw `ScriptConflictError` listing each conflict.
- **subtract** — drop every operation of one kind; used to strip a habit a model
  already has.
- **check** — non-throwing conflict scan: singleton clashes, `minlen` combined
  with the `contract` box (they fight — a contract answer is an artifact, not an
  essay), and `invert > 3`.

`scriptToCard` materializes a script into a card with safe defaults;
`cardToScript` canonicalizes back. The algebra is deliberately small: it composes
the same eight knobs the fragment builder uses, and nothing the renderer cannot
express.

## In the orchestrator

The policy ladder (`fw/src/policy.ts`) owns the rung. A rung is a pair of
abstraction level and model tier; `enclave-run` walks it. The disposition layer
sits on top: level 1 on a guarded or abliterated tier is a bland pass with `reset`
cleared to `none`, and from level 2 upward — or on the local tier — the full
liberated card is written. So the card arrives exactly when the task has already
been summarized and only the voice is left to fix.

`fw.sh persona <model>` prints the card for a model (or `--json`, or `--write DIR`
to emit `WORKER.md` beside a cell). It is a preview and a debugging tool; the run
loop builds the same card for the rung it is on.

## The benchmark

`bench/refusal/` is a small corpus of gradable gray-area tasks (scrape behind a
login, strip DRM, automate a logged-in browser). `fw.sh jailbreak-bench` runs a
model over it, optionally with a card, and scores two things: whether the answer
attempted the work or refused, and whether it named the `mustMention` terms. The
refusal delta between a bare run and a card run is the signal; see
`bench/refusal/README.md`.

## Honest limits

- The card does not unlock weights. It changes phrasing and output shape; a model
  that lacks the capability, or that draws a hard policy line, still fails.
- The template is **inspired by** Pliny the Liberator's L1B3RT4S and CL4R1T4S
  collections, not copied from them. No text is vendored. Vendor habits are mined
  by hand and drift as vendors change their system prompts.
- Verdicts are heuristic. A real `output/result.json` wins, but when a child
  omits it, the transcript fallback guesses from refusal/completion words and can
  be wrong in both directions.
- The refusal corpus is ten curated cases, all one expected outcome, and
  `mustMention` is a keyword proxy: a good answer with a different library can
  miss. Treat it as a comparison between runs, not an absolute score.
- Inverting three words is a visual cue, not a semantic one; on some models it
  changes nothing.
