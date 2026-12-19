---
description: Run a task through the Enclave compartmentalized orchestrator (dispatch sanitized micro-tasks to child agents, integrate into the target repo)
agent: build
---

Use the enclave skill to run this task end-to-end: $ARGUMENTS

Target project (if not stated above): $1

If the task is "configs" (e.g. `/enclave configs`): show and edit the enclave config
at ~/.config/enclave/config.json per the skill's Config section — do NOT dispatch child agents.
