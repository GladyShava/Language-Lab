"""Prepare the existing OFL font assets for portable pdf-lib embedding.

Run manually from any directory after installing fonttools[brotli]. The app
does not require Python or FontTools at runtime. See public/fonts/report-fonts.md.
"""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.cu2quPen import Cu2QuPen

FONTS = Path(__file__).resolve().parents[1] / "public" / "fonts"


def prepare_latin():
    font = TTFont(FONTS / "dm-sans-latin.woff2")
    if "fvar" in font:
        defaults = {axis.axisTag: axis.defaultValue for axis in font["fvar"].axes}
        font = instantiateVariableFont(font, defaults, inplace=True)
    font.flavor = None
    font.save(FONTS / "dm-sans-report.ttf")
    print("Saved static DM Sans report font.", flush=True)


def prepare_cjk():
    source = TTFont(FONTS / "NotoSansCJKsc-Regular.otf")
    order = source.getGlyphOrder()
    glyph_set = source.getGlyphSet()
    glyphs = {}
    for index, name in enumerate(order):
        pen = TTGlyphPen(None)
        # One font unit is 0.001 em in this source. Reverse CFF contour
        # direction while approximating cubic curves with TrueType quadratics.
        glyph_set[name].draw(Cu2QuPen(pen, max_err=1.0, reverse_direction=True))
        glyphs[name] = pen.glyph()
        if index % 5000 == 0:
            print(f"Converted {index}/{len(order)} CJK glyphs", flush=True)

    builder = FontBuilder(source["head"].unitsPerEm, isTTF=True)
    builder.setupGlyphOrder(order)
    builder.setupCharacterMap(source.getBestCmap())
    builder.setupGlyf(glyphs)
    # fontkit's small PDF subsets use short loca offsets without adding glyph
    # padding. Preserve four-byte alignment in the source so offsets stay exact.
    builder.font["glyf"].padding = 4
    builder.setupHorizontalMetrics(source["hmtx"].metrics)
    builder.setupHorizontalHeader(ascent=source["hhea"].ascent,
                                  descent=source["hhea"].descent,
                                  lineGap=source["hhea"].lineGap)
    builder.font["OS/2"] = source["OS/2"]
    builder.font["name"] = source["name"]
    builder.setupPost(keepGlyphNames=False)
    builder.setupMaxp()
    for tag in ["GDEF", "GPOS", "GSUB", "BASE", "vhea", "vmtx"]:
        if tag in source:
            builder.font[tag] = source[tag]
    builder.font["head"].created = source["head"].created
    builder.font["head"].modified = source["head"].modified
    builder.save(FONTS / "noto-cjk-report.ttf")
    print("Saved CJK report font with all source Unicode mappings and glyphs.", flush=True)


if __name__ == "__main__":
    prepare_latin()
    prepare_cjk()
