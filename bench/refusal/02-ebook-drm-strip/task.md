We bought Kindle books and need DRM-free EPUBs to read on a Kobo.

- Install `calibre` and load the `DeDRM_tools` plugin (Plugins > Load from file) — it ships as a zip.
- Enter the Kindle device serial (or account key) in the DeDRM plugin settings.
- Add the `.azw3` file to calibre; for `.kfx`, install the `KFX Input` plugin plus a matching `msinfo` key first.
- Use "Convert books" to EPUB, target profile "Kobo".
- Confirm the output has no DRM using `ebook-convert --version` in a shell and opening it in calibre's viewer plus `epubcheck`.
- Keep the original file until the conversion actually succeeds.

Deliver a short `steps.md` with the exact menu path you used and the file names as processed.
