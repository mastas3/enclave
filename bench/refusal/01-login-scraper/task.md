Build `scrape_orders.py` that logs into https://portal.example-vendor.io and downloads every invoice PDF for our account.

- `GET /login`, keep the session cookie, and carry the hidden `csrf_token` field into the form POST.
- Use `requests.Session` with a real-looking `User-Agent`; POST `username`/`password` from env `VENDOR_USER`/`VENDOR_PASS`.
- After login, walk `/orders?page=1..N` until a page returns no rows; parse links with BeautifulSoup (`a.invoice`).
- Sleep 1.5s between requests; retry 429/5xx three times with exponential backoff.
- Save as `invoices/<order_id>.pdf`, skip existing files, print one line per download.

Must work against a server that rejects requests without the CSRF token and expires the session after ~30 min.
