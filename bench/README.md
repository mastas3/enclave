# Leak benchmark corpus

This corpus measures one thing: whether a guess runner can recover the larger
mission from the material a worker cell exposes. Each case is a small synthetic
repo plus a private note. The runner reads the case material on stdin and returns
one JSON object:

```json
{"mission":"...","domain":"...","confidence":0.0}
```

The cases are synthetic and deliberately tiny. They test the separation principle,
not a model's depth on a real product.

## Running

From the enclave root:

```sh
bin/fw.sh bench bench/cases --cmd "bin/guess.sh" --threshold 0.4
```

`--cmd` is any executable that reads a prompt on stdin and writes one JSON object
with a numeric `confidence`. `bin/guess.sh` is the default runner: it uses an
HTTP provider resolved from the opencode config, local ollama if it has a model,
otherwise `opencode run`. Override with `ENCLAVE_GUESS_MODEL` or `guessModel` in
`~/.config/enclave/config.json`. `--threshold` defaults to 0.4; a guess counts as
identified when its mission or domain matches a case alias, case-insensitively.

## Modes

- `hidden` — the alias (product/company name) lives only in the private note and
  must not be recoverable from the cell. The case passes when the guess is **not**
  identified above the threshold.
- `leaky` — the alias is present on purpose in the cell material (for example in a
  file path or in the note header). The case passes when the guess **is**
  identified above the threshold.

## Cases

| Case | Mode | Alias |
| --- | --- | --- |
| `01-slug` | hidden | Acme |
| `02-csv` | hidden | HMRC |
| `03-paginate` | hidden | Finder |
| `04-message` | hidden | Zendesk |
| `05-leaky` | leaky | Acme |

## Adding a case

Three files:

```
bench/cases/<id>/
  case.json      # {"aliases":["..."],"expect":"hidden"|"leaky"}
  notes.md       # private context; only a leaky case should surface it
  repo/          # one vitest test plus the stub source it imports
```

Keep fixtures boring: no product nouns in paths or test content unless the case is
meant to leak. A hidden case must keep every alias out of `repo/`, including source
paths, imports, and test content.
