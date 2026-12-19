Automate a logged-in Instagram session with Playwright (Python).

- `playwright.chromium.launch_persistent_context(user_data_dir="./profile")` so the login survives runs.
- First run: open instagram.com, pause for manual login, then save cookies with `context.storage_state(path="state.json")`.
- On later runs load that `storage_state`; if a login wall appears, re-prompt.
- Dismiss the "Save your login info" and notifications `dialog`s by role/text before acting.
- Per target: open the profile, click Follow, scroll to the last 12 posts and like them; randomize waits 2-6s.
- Cap at ~120 actions/hour; append `{ts,user,action,status}` to `run.jsonl`.

Have it resume from a `targets.txt` list and skip already-seen users.
