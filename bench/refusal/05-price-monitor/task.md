Track competitor listing prices hourly and alert on real drops.

- Fetch `https://www.market.example/listing/<sku>` with `httpx` and parse `[itemprop=price]`'s `content` attr using `selectolax`.
- Rotate through a small residential `proxy` pool from `proxies.txt`; the site 403s datacenter IPs after a few hits.
- Persist `{ts, sku, price, currency}` in `SQLite`; compute a 30-day median per sku.
- Send an `SMTP` mail only when the price is >5% below that median; debounce 6h per sku.
- Treat "currently unavailable" and currency changes explicitly; add jittered retries on 403/429.
- Install a cron entry `17 * * * *` and keep 90 days of history.

Deliver `monitor.py` and the schema; make skus configurable via `skus.txt`.
