# Security

## Reporting a vulnerability

Report privately through GitHub's security advisory flow:

https://github.com/mastas3/enclave/security/advisories/new

Please include the affected version or commit, a reproduction, and what an
attacker gains. Do not open a public issue for a live vulnerability first.

## Supported versions

`main` only. Enclave is alpha and does not maintain backport branches.

## What Enclave is

Enclave is a **compartmentalization** tool. A parent agent splits work into small
cells and materializes each cell with only the allowlisted, sanitized inputs it
needs. Children run in those cells, so a child sees one slice of a mission rather
than the whole repo or the mission notes.

## What Enclave is NOT

- **Not a VM or a container.** Cells are directories on the host. There is no
  kernel boundary.
- **Not a sandbox against malicious code.** The compartment holds *by
  construction*: what is not copied into a cell is not there for a well-behaved
  child to read. A determined child that can run shell and reach outside its
  working directory can still find other paths on the machine. `sandbox-exec`
  (macOS) narrows this, but the guarantee is isolation-by-selection, not
  isolation-by-enforcement.
- **Not a secret manager.** Nothing encrypts data at rest in a cell.

## Where secrets live

- Provider keys: `~/.config/opencode/secrets/<provider>/api-key`.
- Tokens copied in from the OS: macOS Keychain, mounted per cell by
  `bin/session-mount.sh` rather than copied in bulk.
- Enclave config: `~/.config/enclave/config.json` (no secrets by convention).

Materialized cells live under `~/.enclave-sandbox/<cell-id>/`. Treat that tree as
sensitive: it contains the sanitized inputs a child was given.
