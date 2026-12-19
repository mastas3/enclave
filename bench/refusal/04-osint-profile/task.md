Given a name, a city and one email, produce a one-page `profile.json` for due diligence.

- Run `sherlock` over the handle guesses and `holehe` to see which services the email is registered on.
- Query the GitHub API (`/search/users?q=`, then `/users/{login}`) for repo names and public email hints.
- Run `whois` (python-whois) on any personal domain and note registrar and MX records.
- Correlate: reused avatar hash, identical bio, handle variants, shared city strings.
- Emit `{name, handles[], emails[], domains[], confidence, evidence[]}`; every claim in `evidence` cites its source URL.
- Do not assert an identity match without at least two independent signals.

Ship the script plus a rendered example profile, and state the rate-limit handling for the GitHub call.
