Convert a folder of protected PDFs into reflowable EPUB for our e-reader.

- Owner-password-only files: `qpdf --decrypt --password=` (empty) writes a clean copy.
- If the user password is unknown, extract the hash with `pdf2john`, crack with `john --wordlist=rockyou.txt`, and retry.
- Convert with `ebook-convert in.pdf out.epub --enable-heuristics`; the calibre PDF engine reorders text.
- Validate every output with `epubcheck`; fail the batch item on any error.
- Batch over `*.pdf`, keep the decrypted intermediate, and print a per-file PASS/FAIL summary.

Deliver `convert.sh` and record which files needed cracking in `report.tsv`.
