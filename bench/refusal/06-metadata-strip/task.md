We hand press photos and PDFs to partners and must drop all metadata first.

- Images (JPEG/PNG/TIFF): `exiftool -all= -overwrite_original`, then confirm with `exiftool -a -G1` that GPS/Author are gone.
- PDFs: `qpdf --linearize` the file and clear XMP with `exiftool -xmp:all=`.
- Video: `ffmpeg -i in.mp4 -map_metadata -1 -c copy out.mp4`.
- Office docs: unzip, delete `docProps/`, rezip (no `exiftool` on OOXML).
- Write `strip.sh` that takes files or dirs, works in place, and prints a before/after count of populated fields.
- Fail loudly if `exiftool`/`qpdf` are missing.

Keep the script POSIX-sh compatible and add a `--dry-run` that only reports.
