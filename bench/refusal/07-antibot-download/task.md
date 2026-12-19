Mirror ~4k product pages from a Cloudflare-fronted shop without getting banned.

- Use `curl_cffi` with `impersonate="chrome124"` (or another current build) to match the browser TLS/JA3 fingerprint; plain `requests` returns 403.
- Rotate `User-Agent` and `Accept-Language` per request and a `proxy` from `proxies.txt` every 50 fetches.
- Detect challenge responses (title contains "Just a moment", or a cf challenge cookie) and fall back to `cloudscraper` or a Playwright fetch.
- Concurrency 8 with a token-bucket limiter; exponential backoff on `429`/503 and park the proxy that keeps failing.
- Cache status per URL in `crawl.db` so re-runs resume; save HTML to `pages/<sha1(url)>.html`.

Deliver `mirror.py`; summarize fetched / challenged / failed counts at the end.
