"""Generate the JobPilot favicon/PWA asset set from the fitted 80-unit model.

Source look (verified pixel-wise against the supplied 80x80 image, MAE 0.57/255):
  yellow circle with a black bold "F", transparent corners.
  (apple-touch-icon.png is the one exception: opaque white background, because
  iOS composites PNG alpha as black.)

Run: python3 scripts/generate-favicon.py   (requires Pillow)
"""

import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public")
N = 80
YELLOW = (255, 255, 0)
BLACK = (0, 0, 0)
TRANSPARENT = (255, 255, 255, 0)

STEM = (33.25, 4.0, 39.5, 75.75)
TOP_ARM = (33.25, 4.0, 45.0, 10.25)
MID_ARM = (33.25, 36.75, 45.0, 43.0)


def render_png(size, glyph_scale=1.0, circle_scale=1.0, ss=16, opaque_white=False):
    """Render to size x size with transparent corners (unless opaque_white).

    opaque_white=True keeps an opaque white background, which is what iOS
    apple-touch-icons need (Safari renders PNG alpha as black).
    """
    w = size * ss
    im = (
        Image.new("RGB", (w, w), (255, 255, 255))
        if opaque_white
        else Image.new("RGBA", (w, w), TRANSPARENT)
    )
    d = ImageDraw.Draw(im)
    k = w / N
    cc = w / 2.0
    cr = circle_scale * w / 2.0
    d.ellipse([cc - cr, cc - cr, cc + cr, cc + cr], fill=YELLOW)
    for r in (STEM, TOP_ARM, MID_ARM):
        x0 = (cc / k + (r[0] - N / 2) * glyph_scale) * k
        y0 = (cc / k + (r[1] - N / 2) * glyph_scale) * k
        x1 = (cc / k + (r[2] - N / 2) * glyph_scale) * k
        y1 = (cc / k + (r[3] - N / 2) * glyph_scale) * k
        d.rectangle([x0, y0, x1, y1], fill=BLACK)
    return im.resize((size, size), Image.LANCZOS)


def svg_doc(glyph_scale=1.0, circle_scale=1.0):
    """SVG with a transparent background (corners show whatever is behind)."""
    c = N / 2.0

    def sc(r):
        return [
            round(c + (r[0] - c) * glyph_scale, 3),
            round(c + (r[1] - c) * glyph_scale, 3),
            round(c + (r[2] - c) * glyph_scale, 3),
            round(c + (r[3] - c) * glyph_scale, 3),
        ]

    parts = []
    r = 40 * circle_scale
    parts.append('  <circle cx="40" cy="40" r="%s" fill="#FFFF00" />' % round(r, 3))
    for rect in (sc(STEM), sc(TOP_ARM), sc(MID_ARM)):
        parts.append(
            '  <rect x="%s" y="%s" width="%s" height="%s" fill="#000000" />'
            % (
                rect[0],
                rect[1],
                round(rect[2] - rect[0], 3),
                round(rect[3] - rect[1], 3),
            )
        )
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" '
        'role="img" aria-label="GMP JobPilot">\n' + "\n".join(parts) + "\n</svg>\n"
    )


def main():
    # 1. vector master (what SVG-capable browsers use at any size)
    with open(os.path.join(OUT, "favicon.svg"), "w") as f:
        f.write(svg_doc())
    with open(os.path.join(OUT, "favicon-maskable.svg"), "w") as f:
        f.write(svg_doc(glyph_scale=0.8, circle_scale=0.8))

    # 2. favicon.ico — 16/32/48, 32-bit with alpha
    render_png(48).save(
        os.path.join(OUT, "favicon.ico"),
        sizes=[(16, 16), (32, 32), (48, 48)],
        append_images=[render_png(32), render_png(16)],
    )

    # 3. raster icons
    #    apple-touch-icon stays opaque white: iOS composites PNG alpha as black.
    render_png(180, opaque_white=True).save(os.path.join(OUT, "apple-touch-icon.png"))
    render_png(192).save(os.path.join(OUT, "pwa-192.png"))
    render_png(512).save(os.path.join(OUT, "pwa-512.png"))

    # 4. maskable variants — logo inside the 80% safe zone, transparent outside
    render_png(192, glyph_scale=0.8, circle_scale=0.8).save(
        os.path.join(OUT, "pwa-192-maskable.png")
    )
    render_png(512, glyph_scale=0.8, circle_scale=0.8).save(
        os.path.join(OUT, "pwa-512-maskable.png")
    )

    for f in sorted(os.listdir(OUT)):
        if f.startswith(("favicon", "pwa-", "apple")):
            print(f, os.path.getsize(os.path.join(OUT, f)))


if __name__ == "__main__":
    main()
