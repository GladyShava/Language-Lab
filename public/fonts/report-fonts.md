# PDF report fonts

The report uses two derivatives of the fonts already bundled in this project:

- `dm-sans-report.ttf`: `dm-sans-latin.woff2`, fixed at its default weight of 400
  and converted to TrueType. License: `dm-sans-OFL.txt`.
- `noto-cjk-report.ttf`: `NotoSansCJKsc-Regular.otf`, with cubic outlines converted
  to TrueType quadratics at a maximum error of one font unit (0.001 em). All
  65,535 source glyphs, Unicode character mappings, metrics, and layout tables
  are retained. Glyph data is aligned to four-byte boundaries so short PDF
  subsets retain correct glyph offsets. License: `Noto-CJK-LICENSE.txt`.

Static TrueType files avoid malformed variable-font and CFF subsets in the
current PDF font library. The CJK file is loaded from the app's own public assets
only when needed; each downloaded PDF embeds just its required glyphs.

To regenerate from the existing source assets:

```sh
python -m pip install "fonttools[brotli]"
python build/prepare-report-fonts.py
```

Python and FontTools are preparation tools, not application dependencies.
