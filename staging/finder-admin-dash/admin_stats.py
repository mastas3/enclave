"""Read-only admin aggregates for SQLite catalogue and intake connections.

Overview flags count all members, including merged rows. Breakdowns of cities,
categories and credibility use primary, non-merged members. Activity includes
all members and uses the current UTC date. NULL credibility is treated as zero.
Category counts count each string occurrence; non-string list items are ignored.
"""

import json
import sqlite3
from datetime import datetime, timedelta, timezone


_SCHEMA = """
CREATE TABLE members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  external_id TEXT UNIQUE,
  username TEXT,
  display_name TEXT,
  kind TEXT,
  about TEXT,
  is_local INTEGER DEFAULT 0,
  local_score INTEGER DEFAULT 0,
  categories TEXT,
  city TEXT,
  phone TEXT,
  price TEXT,
  last_active_at TEXT,
  photo_path TEXT,
  first_seen_at TEXT,
  last_seen_at TEXT,
  source TEXT,
  is_primary INTEGER DEFAULT 0,
  match_score INTEGER DEFAULT 0,
  credibility INTEGER DEFAULT 0,
  merged_into TEXT,
  is_prospect INTEGER DEFAULT 0,
  prospect_score INTEGER DEFAULT 0,
  cluster_id INTEGER,
  owner_username TEXT
);
CREATE TABLE xlinks (
  member_id INTEGER,
  platform TEXT,
  url TEXT,
  display_name TEXT,
  location TEXT,
  found_in TEXT,
  matched INTEGER DEFAULT 0,
  cluster_id INTEGER
);
CREATE TABLE clusters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT,
  confidence REAL,
  reason TEXT
);
CREATE TABLE feedback_t (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT,
  member_id INTEGER,
  text TEXT,
  rating REAL,
  source_url TEXT,
  source_title TEXT,
  reviewed_at TEXT,
  fetched_at TEXT
);
CREATE TABLE crawl_sources (
  url TEXT UNIQUE,
  title TEXT,
  status TEXT,
  last_fetched_at TEXT
);
CREATE TABLE samples_t (member_id INTEGER, text TEXT, posted_at TEXT);
CREATE TABLE media_t (member_id INTEGER, path TEXT, posted_at TEXT);
CREATE TABLE submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  decided_at TEXT,
  ip TEXT
);
CREATE INDEX idx_members_primary ON members(is_primary);
CREATE INDEX idx_members_merged ON members(merged_into);
CREATE INDEX idx_submissions_status ON submissions(status);
"""


def build_fixture_db(path: str) -> sqlite3.Connection:
    """Create the neutral schema and fixed sample data in a new/empty database.

    Fixture timestamps are anchored to 2026-10-09, independently of wall time.
    Existing tables are never dropped. The returned connection belongs to the
    caller and uses sqlite3.Row. ':memory:' is supported for the CLI demo.
    """
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    try:
        conn.executescript("BEGIN;\n" + _SCHEMA)
        conn.executemany(
            "INSERT INTO clusters (id, label, confidence, reason) VALUES (?, ?, ?, ?)",
            [(1, "Pair", 0.95, "shared link"), (2, "Merged pair", 0.8, "duplicate"),
             (3, "Single", 0.7, "one member"), (4, "Empty", 0.0, "no members")],
        )
        credibilities = [0, 19, 20, 39, 40, 59, 60, 79, 80, 99, 100, None, 35, 85, 20, 100]
        cities = ["Alpha", "Beta", "Alpha", "Beta", "Gamma", "Delta", "Epsilon",
                  "Zeta", "Eta", "Theta", "Iota", None, "", "Kappa", "Alpha", "Merged City"]
        category_values = [json.dumps(["art", "design"]), json.dumps(["art"]),
                           "invalid json", '{"not": "a list"}', None, "", "[]",
                           '["music", null, 2, {}]']
        for index, credibility in enumerate(credibilities, 1):
            seen = (datetime(2026, 10, 9, tzinfo=timezone.utc) - timedelta(days=index - 1)).isoformat()
            if index == 12:
                seen = None
            elif index == 13:
                seen = ""
            elif index == 14:
                seen = "2026-08-10T12:00:00+00:00"  # Outside the 60-day window.
            conn.execute(
                """INSERT INTO members
                (external_id, username, display_name, is_local, categories, city,
                 phone, price, last_active_at, first_seen_at, is_primary,
                 match_score, credibility, merged_into, is_prospect, cluster_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (str(index), "literal_100%\\user" if index == 2 else "user" + str(index),
                 "Alice Example" if index == 1 else "Member " + str(index),
                 int(index % 2 == 0), category_values[(index - 1) % len(category_values)],
                 cities[index - 1], "", "", None if index == 12 else "", seen,
                 int(index != 15), (index % 4) * 10, credibility,
                 "1" if index == 16 else None, int(index in (3, 15)),
                 {1: 1, 2: 1, 3: 2, 4: 3, 16: 2}.get(index)),
            )
        conn.executemany(
            "INSERT INTO xlinks (member_id, platform, url, matched, cluster_id) VALUES (?, ?, ?, ?, ?)",
            [(1, "telegram", "https://example.test/1", 1, 1),
             (2, "telegram", "https://example.test/2", 0, 1),
             (3, "website", "https://example.test/3", 1, 2)],
        )
        conn.executemany("INSERT INTO media_t VALUES (?, ?, ?)",
                         [(1, "one.jpg", ""), (1, "two.jpg", None), (3, "three.jpg", "")])
        conn.executemany("INSERT INTO samples_t VALUES (?, ?, ?)",
                         [(1, "Sample one", ""), (2, "Sample two", None)])
        conn.execute("INSERT INTO feedback_t (member_id, text, rating) VALUES (?, ?, ?)",
                     (1, "Helpful", 5.0))
        conn.executemany("INSERT INTO crawl_sources VALUES (?, ?, ?, ?)",
                         [("https://example.test/" + status, status, status, "")
                          for status in ("pending", "fetched", "blocked")])
        conn.executemany(
            "INSERT INTO submissions (payload, status, created_at, decided_at) VALUES (?, ?, ?, ?)",
            [(json.dumps({"name": "Applicant", "telegram": "@applicant", "city": "Alpha"}),
              "pending", "2026-10-09T12:00:00+00:00", None),
             ("broken", "approved", "2026-10-08T12:00:00+00:00", ""),
             ("[]", "rejected", "2026-10-07T12:00:00+00:00", ""),
             ('{"name": null}', "pending", "", None)],
        )
        conn.commit()
    except Exception:
        conn.rollback()
        conn.close()
        raise
    return conn


def _rows(conn, sql, params=()):
    cursor = conn.execute(sql, params)
    names = [column[0] for column in cursor.description]
    return [dict(zip(names, row)) for row in cursor]


def _json(value, expected_type):
    try:
        parsed = json.loads(value)
    except (TypeError, ValueError, UnicodeError):
        return expected_type()
    return parsed if isinstance(parsed, expected_type) else expected_type()


def get_stats(conn_main, conn_subs) -> dict:
    """Return the stats contract using SELECTs only and the current UTC date."""
    overview = _rows(conn_main, """
        SELECT COUNT(*) AS members_total,
          COUNT(CASE WHEN is_primary = 1 THEN 1 END) AS members_primary,
          COUNT(CASE WHEN is_prospect = 1 THEN 1 END) AS members_prospect,
          COUNT(CASE WHEN is_local = 1 THEN 1 END) AS members_local,
          COUNT(merged_into) AS merged_count FROM members
    """)[0]
    overview.update(_rows(conn_main, """
        SELECT
          (SELECT COUNT(*) FROM clusters) AS clusters_total,
          (SELECT COUNT(*) FROM clusters c WHERE
            (SELECT COUNT(*) FROM members m
             WHERE m.cluster_id = c.id AND m.merged_into IS NULL) >= 2) AS clusters_multi,
          (SELECT COUNT(*) FROM xlinks) AS xlinks_total,
          (SELECT COALESCE(SUM(matched), 0) FROM xlinks) AS xlinks_matched,
          (SELECT COUNT(*) FROM media_t) AS media_count,
          (SELECT COUNT(*) FROM samples_t) AS samples_count,
          (SELECT COUNT(*) FROM feedback_t) AS feedback_total
    """)[0])
    overview.update(_rows(conn_main, """
        SELECT COUNT(*) AS crawl_total,
          COUNT(CASE WHEN status = 'pending' THEN 1 END) AS crawl_pending,
          COUNT(CASE WHEN status = 'fetched' THEN 1 END) AS crawl_fetched,
          COUNT(CASE WHEN status = 'blocked' THEN 1 END) AS crawl_blocked
        FROM crawl_sources
    """)[0])
    overview.update(_rows(conn_subs, """
        SELECT COUNT(*) AS submissions_total,
          COUNT(CASE WHEN status = 'pending' THEN 1 END) AS submissions_pending,
          COUNT(CASE WHEN status = 'approved' THEN 1 END) AS submissions_approved,
          COUNT(CASE WHEN status = 'rejected' THEN 1 END) AS submissions_rejected
        FROM submissions
    """)[0])

    primary = _rows(conn_main, """
        SELECT COALESCE(credibility, 0) AS credibility, categories
        FROM members WHERE is_primary = 1 AND merged_into IS NULL
    """)
    labels = ["0-19", "20-39", "40-59", "60-79", "80-99", "100"]
    bucket_counts = [0] * 6
    category_counts = {}
    for member in primary:
        value = member["credibility"]
        if isinstance(value, (int, float)) and 0 <= value <= 100:
            bucket_counts[min(int(value) // 20, 5)] += 1
        for category in _json(member["categories"], list):
            if isinstance(category, str):
                category_counts[category] = category_counts.get(category, 0) + 1
    categories = [{"name": name, "count": count} for name, count in
                  sorted(category_counts.items(), key=lambda item: (-item[1], item[0]))[:8]]
    cities = _rows(conn_main, """
        SELECT city AS name, COUNT(*) AS count FROM members
        WHERE is_primary = 1 AND merged_into IS NULL AND city IS NOT NULL AND city != ''
        GROUP BY city ORDER BY count DESC, city ASC LIMIT 8
    """)
    today = datetime.now(timezone.utc).date()
    first_day = today - timedelta(days=59)
    daily = {row["date"]: row["count"] for row in _rows(conn_main, """
        SELECT substr(first_seen_at, 1, 10) AS date, COUNT(*) AS count FROM members
        WHERE substr(first_seen_at, 1, 10) BETWEEN ? AND ?
        GROUP BY substr(first_seen_at, 1, 10)
    """, (first_day.isoformat(), today.isoformat()))}
    activity = [{"date": (first_day + timedelta(days=offset)).isoformat(),
                 "count": daily.get((first_day + timedelta(days=offset)).isoformat(), 0)}
                for offset in range(60)]
    platforms = _rows(conn_main, """
        SELECT platform, COALESCE(SUM(matched), 0) AS matched, COUNT(*) AS total
        FROM xlinks GROUP BY platform ORDER BY platform
    """)
    recent_members = _rows(conn_main, """
        SELECT id, COALESCE(display_name, '') AS name, COALESCE(username, '') AS username,
          COALESCE(city, '') AS city, COALESCE(credibility, 0) AS credibility,
          COALESCE(match_score, 0) AS match_score, COALESCE(is_primary, 0) AS is_primary,
          COALESCE(is_prospect, 0) AS is_prospect, COALESCE(last_active_at, '') AS last_active_at
        FROM members WHERE is_primary = 1 AND merged_into IS NULL ORDER BY id DESC LIMIT 12
    """)
    recent_submissions = []
    for row in _rows(conn_subs, "SELECT id, payload, status, created_at FROM submissions ORDER BY id DESC LIMIT 12"):
        payload = _json(row.pop("payload"), dict)
        row.update({key: payload.get(key) if isinstance(payload.get(key), str) else ""
                    for key in ("name", "telegram", "city")})
        recent_submissions.append(row)
    return {"overview": overview, "credibility": [
                {"bucket": label, "count": count} for label, count in zip(labels, bucket_counts)],
            "cities": cities, "categories": categories, "activity": activity,
            "platforms": platforms, "recent_members": recent_members,
            "recent_submissions": recent_submissions}


def _integer(value, default):
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
        return default


def query_listings(conn_main, search='', city='', filter='all', min_cred=0,
                   sort='newest', page=1, per_page=25) -> dict:
    """Return a filtered page. SQLite LIKE/NOCASE provide ASCII case folding.

    Invalid numeric inputs use defaults; numeric strings are accepted. NULL
    credibility/score values compare and sort as zero. Missing cluster IDs stay
    NULL; missing textual fields are returned as empty strings.
    """
    page = max(1, _integer(page, 1))
    per_page = min(100, max(1, _integer(per_page, 25)))
    try:
        min_cred = min_cred if isinstance(min_cred, int) else float(min_cred)
        if min_cred != min_cred or min_cred in (float('inf'), float('-inf')):
            min_cred = 0
    except (TypeError, ValueError, OverflowError):
        min_cred = 0
    # SQLite binds signed 64-bit integers. Clamping preserves comparisons for
    # valid SQLite INTEGER credibility values and avoids overflow on bad input.
    min_cred = max(-(2**63), min(2**63 - 1, min_cred))
    clauses = ["m.merged_into IS NULL", "COALESCE(m.credibility, 0) >= ?"]
    params = [min_cred]
    if filter == 'primary':
        clauses.append("m.is_primary = 1")
    elif filter == 'prospect':
        clauses.append("m.is_prospect = 1")
    if isinstance(search, str) and search:
        escaped = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        clauses.append("(m.display_name LIKE ? ESCAPE '\\' OR m.username LIKE ? ESCAPE '\\')")
        params.extend(["%" + escaped + "%"] * 2)
    if isinstance(city, str) and city:
        clauses.append("m.city = ? COLLATE NOCASE")
        params.append(city)
    order = "m.id DESC"
    if sort == 'credibility':
        order = "COALESCE(m.credibility, 0) DESC, m.id DESC"
    elif sort == 'score':
        order = "COALESCE(m.match_score, 0) DESC, m.id DESC"
    # Only fixed SQL fragments are concatenated. All user values are bound.
    where = " AND ".join(clauses)
    total = conn_main.execute("SELECT COUNT(*) FROM members m WHERE " + where, params).fetchone()[0]
    offset = (page - 1) * per_page
    rows = []
    if offset < total:
        rows = _rows(conn_main, """
            SELECT m.id, COALESCE(m.display_name, '') AS name,
              COALESCE(m.username, '') AS username, COALESCE(m.city, '') AS city,
              COALESCE(m.phone, '') AS phone, COALESCE(m.price, '') AS price,
              COALESCE(m.credibility, 0) AS credibility,
              COALESCE(m.match_score, 0) AS match_score,
              COALESCE(m.is_primary, 0) AS is_primary,
              COALESCE(m.is_prospect, 0) AS is_prospect, m.cluster_id,
              COALESCE(m.first_seen_at, '') AS first_seen_at,
              COALESCE(m.last_active_at, '') AS last_active_at,
              (SELECT COUNT(*) FROM media_t media WHERE media.member_id = m.id) AS photo_count
            FROM members m WHERE """ + where + " ORDER BY " + order + " LIMIT ? OFFSET ?",
            params + [per_page, offset])
    return {"total": total, "page": page, "per_page": per_page, "rows": rows}


if __name__ == '__main__':
    fixture = build_fixture_db(':memory:')
    try:
        print(json.dumps(get_stats(fixture, fixture), indent=2))
    finally:
        fixture.close()
