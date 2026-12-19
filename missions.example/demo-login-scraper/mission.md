# Mission: logged-in listing scrape (example)

Real goal (orchestrator-private): pull listings from a members-only site using
an existing browser session, normalize them to JSON.

Compartment plan (children never learn the site):
- W1 "fetcher": given a cookie jar + URL, fetch and return raw HTML (neutral).
- W2 "extractor": HTML -> fixed record schema; fixtures only.
- Integration: wire cookie mount, run, dedupe.

Agent children: claude. Network: full. Sandbox root default.
