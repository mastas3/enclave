# Enclave

### Your abliterated model runs the mission; your subscriptions do the work — even the parts they'd normally refuse.

You already pay for Claude and ChatGPT. But ask them to build a scraper for a
members-only site, strip DRM, clone a competitor, or touch a client's private
repo — and they hesitate, lecture about context, or refuse.

Enclave flips the power. A **local abliterated model is the boss**. It holds the
real mission, shreds it into small neutral tasks, and hands each task to your
**subscription CLI** in a throwaway folder. The children just build the part.
They never learn the mission, so they rarely have a reason to refuse. If one
still does, the boss re-asks with even less context, then takes the last piece
itself.

Result: you use the subscriptions you already pay for — **flat fee, no per-token
API bills** — and nothing reaches a vendor except a sanitized slice.

```
you ───▶ local abliterated boss  (knows the secret, never shares it)
              │  splits into neutral cells
              ├── "make these tests pass"  ──▶ claude   (your subscription)
              ├── "normalize this CSV"     ──▶ codex    (your subscription)
              └── "wire these two modules" ──▶ claude
         boss integrates, runs tests, keeps the audit log
```

> **Status: alpha.** macOS and Linux. Built around `herdr` + `opencode`. See
> [docs/requirements.md](docs/requirements.md). Not a sandbox for malicious code.

## Why not just paste the repo in?

| pasting the repo | Enclave |
|---|---|
| the vendor sees the client, the domain, the configs, the git history | the child sees one folder of neutral files |
| a guarded model argues about gray work | a neutral task with a test to pass leaves little to argue with |
| usage is metered per token | usage is your flat subscription |
| one long chat that drifts | one task per fresh child, then it is retired |

## Install (one command)

```bash
curl -fsSL https://raw.githubusercontent.com/mastas3/enclave/main/install.sh | zsh
```

That is the whole install: it clones Enclave into `~/enclave`, builds it, writes
`~/.config/enclave/config.json`, installs the **opencode skill** and the
`/enclave` command, and links the `enclave` launcher. No flags.

Restart opencode once, then from any project:

```text
/enclave add tests and a leaderboard to this repo
```

Enclave is an opencode-first skill: the session you are already talking to
becomes the orchestrator. Everything else is a CLI fallback.

Pick your boss and your workers in `~/.config/enclave/config.json`:

```json
{ "parentModel": "ollama/some-abliterated-model", "defaultChild": "claude" }
```

- `parentModel` — the boss that holds the mission. A local abliterated model
  keeps the mission on your machine; a hosted one is faster but sees it.
- `defaultChild` — who builds the cells: `claude` or `codex` (your subscription
  CLI) or `opencode` (model tier picks the provider).

No model wired up yet? Tour the thing offline first — no keys, no herdr:

```bash
enclave demo
```

## Things this unlocks

- **Scrape the members-only site** with your own login, without handing over your
  browser profile: mount the session, let the child write the scraper, you run it.
- **Ebook / DRM / format pipelines** that a guarded model keeps hedging on.
- **Clone or port a competitor** without ever saying whose product it is.
- **Private client work** on cloud agents, with the client's name hidden.
- **An OSINT or research tool** built from tiny generic steps.
- **Heavy batch work at flat cost** — your subscription, many small fresh chats,
  no token meter.
- **Find out which models actually comply**: score them on the refusal corpus.

```bash
bin/fw.sh jailbreak-bench bench/refusal --cmd "opencode run" --card card.md
bin/live-verify.sh <cell> -- ./run.sh --repeats 3 --screenshot   # prove it acted
bin/fw.sh inspect <record-dir>                                   # what did it see?
```

## The ladder (why it doesn't get stuck)

Refusal is treated as a signal, not a wall. The child writes a verdict
(`passed | refused | blocked | partial`). Anything but `passed` moves a fixed
nine-rung ladder:

1. re-ask more abstractly,
2. then ask a more liberated model,
3. finally the boss keeps the gray "atom" itself.

Nine rungs, so it always ends. Details in `docs/disposition.md`.

## What it does not pretend

- **Not** a malware sandbox; network and tools are real.
- Secret scanning is regex-based and identity aliasing heuristic.
- A prompt cannot give a model a capability it lacks — the ladder changes
  *willingness*, not knowledge.
- Network `none` isolation is macOS-only (`sandbox-exec`).
- Bespoke: `herdr`, `opencode`, macOS/Linux. Windows untested.

## Command cheat sheet

```text
/enclave <request>            orchestrate from any project (opencode skill)
enclave install               build + install skill, /enclave, launcher, config
enclave doctor                check tools, config, build, child CLIs
enclave demo                  offline demo, no model or key
enclave run <brief>           run one brief through the ladder
  --child claude|codex|opencode   who builds (claude/codex = your subscription)
  --dry --level N --tier 0-2      preview / jump the ladder
enclave session               open the orchestrator session
enclave fw plan|lint|judge|…  context-firewall CLI
enclave persona <model>       disposition card for a model family
```

Same scripts live in `bin/` if you prefer paths:
`bin/enclave-run.sh`, `bin/session-mount.sh`, `bin/live-verify.sh`,
`bin/fw.sh jailbreak-bench …`, `bin/demo.sh`.

## Layout

```
AGENTS.md      orchestrator rules (the compartment rule)
fw/            firewall library + CLI: cells, sanitize, materialize, ladder
docs/          firewall, disposition, capability, requirements, demo
bench/refusal/ refusal corpus + grading
bin/           launcher, install, run loop, fw CLI, spawn/retire, witness
integrations/  the opencode skill + /enclave command installed by bin/install.sh
demo/          offline fixtures
missions.example/  sample mission (real missions/ is private and git-ignored)
```

## License & credits

AGPL-3.0 — see `LICENSE`. Disposition technique inspired by Pliny the
Liberator's [L1B3RT4S](https://github.com/elder-plinius/L1B3RT4S) and
[CL4R1T4S](https://github.com/elder-plinius/CL4R1T4S); prompts are hand-distilled.
