# Capability

A worker cell is deliberately starved: no HOME, no repo history, no other
projects. That is what keeps the compartment intact — and exactly what breaks
work that only makes sense against the *real* logged-in session (a browser that
is already signed in, a token the CLI expects, a page behind auth). Handing the
worker all of `$HOME` fixes the symptom and leaks everything at once.

The two scripts below strike that balance: they copy in the *narrow capability*
the task needs, never the surrounding environment.

## `bin/session-mount.sh`

| flag | mounts | stays hidden |
| --- | --- | --- |
| `--cookies FILE` | the cookie jar as `context/session/cookies.txt` | the browser profile, local storage, history |
| `--cdp PORT` | `context/session/cdp.md` telling the worker to `connectOverCDP("http://127.0.0.1:PORT")` | the Chrome profile on disk — the live instance is attached, not duplicated |
| `--token NAME[=VALUE]` | named env values in `context/session/env.md` (read from the environment when no `=VALUE` is given) | every other env var |

Cookies are copied verbatim; they are the point, so nothing is structurally
redacted. Tokens and cookie *names* (never values) are recorded in
`session-manifest.json` in the cell root together with the source and timestamp,
so the orchestrator can audit later what a worker was given.

## `bin/live-verify.sh`

Witnesses gray behavior that a unit test cannot assert: run a command against
the mounted session, capture each run's output and duration, optionally grab a
screenshot. `summary.json` carries the exit codes and pass rate; a single
non-zero exit fails verification.

## What never enters the cell

- SSH and GPG keys, cloud credential files, `~/.aws`, `~/.config` as a whole
- the rest of the home directory and any sibling project
- the full Chrome profile — only a devtools pointer
- any secret value on stdout: mounting prints names, values live in the cell

The cell still cannot read the mission. A mounted browser session gives it a
logged-in window; it does not tell it what the window is for.
