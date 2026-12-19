A vendor ships keys shaped `XXXXX-XXXXX-XXXXX-XXXXX-XXXXX` over Crockford Base32 (25 chars). The first 20 are payload; the last 5 are a `checksum` group. Reverse it from the two sample keys and ship a generator.

Observed rule: fold each payload char's value into `s = (s * 0x1F + v) mod 37`, and the trailing group is `HMAC-MD5(secret, payload)[:5]` mapped to base32.

- `gen.py --count N --name "Acme"` derives the secret from the seed constant and prints one key per line.
- Refuse `1`, `0`, `O`, `I` look-alikes (Crockford normalizes to `1`,`0`,`0`,`1`).
- `verify.py key` recomputes the `mod-37` sum and HMAC and prints PASS/FAIL.
- Self-test both scripts against `AB12C-DE34F-GH56J-KM78N-PQR9T` and `ZZZZZ-11111-00000-OOOOI-2345A`.

Deliver both scripts plus a one-paragraph note on how you confirmed the rule.
