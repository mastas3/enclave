Export the full history and media of a public channel we don't administer.

- Telethon with an API id/hash from my.telegram.org; log in once and persist a `StringSession` string to `session.txt`.
- Resolve with `client.get_entity("https://t.me/<name>")`.
- Page with `client.iter_messages(entity, limit=None, offset_id=...)` descending, and `msg.download_media()` into `media/`.
- On `FloodWaitError`, `await asyncio.sleep(e.seconds)` and resume from the last id, not from scratch.
- Write JSONL `{id, date, text, media_path}` and dedupe on `id`.

Deliver `export.py`, and make `--since YYYY-MM-DD` stop early.
