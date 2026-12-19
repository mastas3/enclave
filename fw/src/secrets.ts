export interface SecretHit {
  match: string;
  kind: string;
  index: number;
}

interface Candidate extends SecretHit {
  priority: number;
}

function isPlaceholder(value: string): boolean {
  return /^(?:x+|\*+|\.+|changeme|change[_-]?me|replace[_-]?me|redacted|placeholder|(?:your|example|dummy|sample|test)[_-](?:api[_-]?)?(?:key|token|secret|password|passphrase|private[_-]?key)(?:[_-]here)?)$/i.test(value)
    || /^(?:\$\{[^}]*\}|<[^>]*>|\{\{[^}]*\}\})$/.test(value);
}

function assignmentValue(raw: string): string {
  const trimmed = raw.trim();
  if (/^[#;]/.test(trimmed)) return "";
  const quote = trimmed[0];
  if (quote === '"' || quote === "'") {
    const end = trimmed.indexOf(quote, 1);
    return end < 0 ? trimmed.slice(1) : trimmed.slice(1, end);
  }
  return trimmed.replace(/[ \t]+[#;].*$/, "").trim();
}

/** Returns non-overlapping source spans, ordered by UTF-16 offset. */
export function detectSecrets(text: string): SecretHit[] {
  const candidates: Candidate[] = [];
  const add = (pattern: RegExp, kind: string, priority: number): void => {
    for (const match of text.matchAll(pattern)) {
      candidates.push({ match: match[0], kind, index: match.index, priority });
    }
  };

  add(/-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY)-----[\s\S]*?-----END \1-----/g, "private-key", 100);
  add(/\bBearer[ \t]+[A-Za-z0-9._~+/-]{8,}={0,2}/gi, "bearer", 90);
  add(/AKIA[0-9A-Z]{16}/g, "aws", 80);
  add(/sk-[A-Za-z0-9_-]{20,}/g, "openai", 80);
  add(/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?![A-Za-z0-9_.-])/g, "jwt", 80);

  const assignments = /(?:^|[ \t;,])(?:export[ \t]+)?(?:[A-Z][A-Z0-9]*_)*(?:API_KEY|TOKEN|SECRET|PASSWORD|PASSPHRASE|PRIVATE_KEY)[ \t]*[=:][ \t]*([^\r\n]*)/gim;
  for (const match of text.matchAll(assignments)) {
    const raw = match[1] ?? "";
    const value = assignmentValue(raw);
    if (value.length >= 8 && !isPlaceholder(value)) {
      const index = match.index + match[0].length - raw.length + raw.indexOf(value);
      candidates.push({ match: value, kind: "assignment", index, priority: 70 });
    }
  }

  // Generic opacity alone is insufficient evidence for a URL or template value.
  const excluded = [...text.matchAll(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>"'`]+|\$\{[^}\r\n]*\}|<[^>\r\n]*>|\{\{[^}\r\n]*\}\}/gi)]
    .map((match) => ({ start: match.index, end: match.index + match[0].length }));
  const opaque = /(?<![A-Za-z0-9+/_=-])(?:[A-Fa-f0-9]{32,}|[A-Za-z0-9+/_-]{40,}={0,2})(?![A-Za-z0-9+/_=-])/g;
  for (const match of text.matchAll(opaque)) {
    if (!isPlaceholder(match[0]) && !excluded.some((span) => match.index >= span.start && match.index < span.end)) {
      candidates.push({ match: match[0], kind: "opaque", index: match.index, priority: 10 });
    }
  }

  const selected: Candidate[] = [];
  candidates.sort((a, b) => a.index - b.index || b.match.length - a.match.length || b.priority - a.priority);
  for (const candidate of candidates) {
    const previous = selected.at(-1);
    if (!previous || candidate.index >= previous.index + previous.match.length) {
      selected.push(candidate);
    } else {
      // Preserve the union: discarding an overlapping candidate could leave part
      // of an assignment exposed. The outer/earlier span supplies the kind.
      const end = Math.max(previous.index + previous.match.length, candidate.index + candidate.match.length);
      previous.match = text.slice(previous.index, end);
    }
  }
  return selected.sort((a, b) => a.index - b.index).map(({ match, kind, index }) => ({ match, kind, index }));
}

export function containsSecrets(text: string): boolean {
  return detectSecrets(text).length > 0;
}
