"""Build Pi Workbench's icon set from the ChatGPT-drawn logo.

Run: python tools/make-icons.py (requires Pillow).

The artwork was drawn by ChatGPT (see docs/pi-branding.md): a graphite pi
glyph whose right leg folds into a workbench, a periwinkle notebook lid and
a violet-blue dot on a white field. The delivered master
(docs/icon-reference/pi-workbench-logo-source.png) also carries a "pi Workbench"
wordmark; GLYPH_BOX crops that line away and only the mark survives. The
remaining flat artwork is re-matted to transparency by projecting every
pixel onto the line between white and its nearest ink colour, which removes
the paper background and the soft anti-aliasing without leaving a halo.

Two outputs share that master:

* ``apps/desktop/src/assets/pi-mark.png`` keeps a transparent background so
  the in-app mark sits on the light sidebar/about card (the UI draws a white
  badge behind it, which also keeps the graphite glyph legible in the dark
  and parchment themes).
* The platform icons (``icons/*.png``, ``.ico``, ``.icns``) place the glyph
  on a full-bleed white squircle with a hairline cool-grey border, so the
  icon stays crisp in a 16px title bar and readable on a dark taskbar.
"""
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "apps/desktop/src-tauri/icons"
ASSETS = ROOT / "apps/desktop/src/assets"
SOURCE = ROOT / "docs" / "icon-reference" / "pi-workbench-logo-source.png"

# Versioned shortcut icon: Explorer caches icons per path, so a new name is
# what actually refreshes an installed shortcut.
SHORTCUT_ICON = "pi-workbench-iso-v4.ico"
LEGACY_SHORTCUT_ICONS = ("pi-workbench-iso-v2.ico", "pi-workbench-iso-v3.ico")

# The mark on the delivered master, measured against its white field. The
# lower edge stops above the "pi Workbench" wordmark (y=816..950), so the
# wordmark is never part of any export.
GLYPH_BOX = (398, 366, 856, 754)

# Flat inks of the artwork. Every pixel is snapped to the nearest one and
# given an alpha from its distance to white along that ink's axis.
INKS = ((54, 57, 64), (148, 155, 220), (110, 124, 250))
WHITE = (255, 255, 255)
# Coverage below this is paper grain or a compression halo, not ink.
ALPHA_FLOOR = 0.06

# A white tile keeps the graphite glyph visible on dark taskbars and in the
# 16px title bar. Its corner radius and hairline follow the Windows squircle
# proportions closely enough to read as a native app icon.
TILE_RADIUS = 0.225
TILE_FILL = (255, 255, 255, 255)
TILE_BORDER = (228, 229, 230, 255)
TILE_BORDER_WIDTH = 0.008  # share of the tile's edge, floored at 1px
# Ink width as a share of the tile. Small icons get a little more room so the
# glyph stays readable in a 16px title bar; large tiles keep an even margin.
GLYPH_SHARE = 0.70
GLYPH_SHARE_SMALL = {24: 0.82, 48: 0.76}

SIZES = [
    (32, "32x32.png"), (128, "128x128.png"),
    (256, "128x128@2x.png"), (512, "icon.png"),
]
STORE_SIZES = [(size, f"Square{size}x{size}Logo.png") for size in
               [30, 44, 71, 89, 107, 142, 150, 284, 310]] + [(50, "StoreLogo.png")]
ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]


def _matte(image: Image.Image) -> Image.Image:
    """Replace the white field and anti-aliased edges with transparency."""
    rgb = image.convert("RGB")
    width, height = rgb.size
    src = rgb.load()
    out = Image.new("RGBA", (width, height))
    dst = out.load()
    axes = [
        (WHITE[0] - ink[0], WHITE[1] - ink[1], WHITE[2] - ink[2])
        for ink in INKS
    ]
    lengths = [max(1.0, ax[0] ** 2 + ax[1] ** 2 + ax[2] ** 2) for ax in axes]
    for y in range(height):
        for x in range(width):
            r, g, b = src[x, y]
            nearest = 0
            best = None
            for index, ink in enumerate(INKS):
                distance = (r - ink[0]) ** 2 + (g - ink[1]) ** 2 + (b - ink[2]) ** 2
                if best is None or distance < best:
                    best, nearest = distance, index
            ax = axes[nearest]
            coverage = (
                (WHITE[0] - r) * ax[0]
                + (WHITE[1] - g) * ax[1]
                + (WHITE[2] - b) * ax[2]
            ) / lengths[nearest]
            if coverage <= ALPHA_FLOOR:
                alpha = 0
            else:
                alpha = min(1.0, (coverage - ALPHA_FLOOR) / (1 - ALPHA_FLOOR))
            ink = INKS[nearest]
            dst[x, y] = (ink[0], ink[1], ink[2], round(alpha * 255))
    # Trim the paper margin left by the anti-aliasing floor.
    bbox = out.getbbox()
    return out.crop(bbox) if bbox else out


def _tighten_and_pad(image: Image.Image, padding: float) -> Image.Image:
    """Crop to the glyph's bounding box, then pad evenly on all sides."""
    bbox = image.getbbox()
    if bbox is None:
        return image
    glyph = image.crop(bbox)
    gw, gh = glyph.size
    pad = round(max(gw, gh) * padding)
    canvas = Image.new("RGBA", (gw + 2 * pad, gh + 2 * pad), (0, 0, 0, 0))
    canvas.paste(glyph, (pad, pad))
    return canvas


@lru_cache(maxsize=1)
def glyph() -> Image.Image:
    """The mark alone: matted, cropped tight, no wordmark, no padding."""
    if not SOURCE.is_file():
        raise SystemExit(f"logo source not found: {SOURCE}")
    board = Image.open(SOURCE).convert("RGBA")
    return _matte(board.crop(GLYPH_BOX))


@lru_cache(maxsize=1)
def mark() -> Image.Image:
    """The 512px in-app mark: transparent, with even breathing room."""
    art = _tighten_and_pad(glyph(), 0.04)
    side = max(art.size)
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.alpha_composite(
        art, ((side - art.width) // 2, (side - art.height) // 2)
    )
    return canvas.resize((512, 512), Image.Resampling.LANCZOS)


def _tile(render: int) -> Image.Image:
    """An empty white squircle with a hairline border, rendered large."""
    tile = Image.new("RGBA", (render, render), (0, 0, 0, 0))
    draw = ImageDraw.Draw(tile)
    border = max(1, min(round(render * TILE_BORDER_WIDTH), round(render / 64)))
    draw.rounded_rectangle(
        (0, 0, render - 1, render - 1),
        radius=round(render * TILE_RADIUS),
        fill=TILE_FILL,
        outline=TILE_BORDER,
        width=border,
    )
    return tile


def make_icon(size: int) -> Image.Image:
    """A platform icon: the mark on the white squircle, at the given size."""
    # Supersample enough to keep the squircle and the letterforms smooth.
    render = size * (2 if size > 160 else 4)
    tile = _tile(render)
    art = glyph()
    share = GLYPH_SHARE
    for ceiling, value in sorted(GLYPH_SHARE_SMALL.items()):
        if size <= ceiling:
            share = value
            break
    target = render * share
    scale = target / art.width
    art = art.resize(
        (max(1, round(art.width * scale)), max(1, round(art.height * scale))),
        Image.Resampling.LANCZOS,
    )
    tile.alpha_composite(art, ((render - art.width) // 2, (render - art.height) // 2))
    return tile.resize((size, size), Image.Resampling.LANCZOS)


def make_transparent(size: int) -> Image.Image:
    """The bare mark on transparency, used by previews and documentation."""
    art = _tighten_and_pad(glyph(), 0.02)
    scale = size / max(art.size)
    art = art.resize(
        (max(1, round(art.width * scale)), max(1, round(art.height * scale))),
        Image.Resampling.LANCZOS,
    )
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.alpha_composite(
        art, ((size - art.width) // 2, (size - art.height) // 2)
    )
    return canvas


def _write_ico(path: Path) -> None:
    frames = [make_icon(size) for size in ICO_SIZES]
    # Pillow keeps every size only when the largest frame is the base image.
    frames[-1].save(
        path,
        format="ICO",
        sizes=[(size, size) for size in ICO_SIZES],
        append_images=frames[:-1],
    )


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for size, filename in SIZES + STORE_SIZES:
        make_icon(size).save(OUT / filename)
    _write_ico(OUT / "icon.ico")
    (OUT / SHORTCUT_ICON).write_bytes((OUT / "icon.ico").read_bytes())
    for stale in LEGACY_SHORTCUT_ICONS:
        (OUT / stale).unlink(missing_ok=True)
    make_icon(512).save(OUT / "icon.icns", format="ICNS")
    # Also export the in-app mark used by the sidebar and the About panel.
    ASSETS.mkdir(parents=True, exist_ok=True)
    mark().save(ASSETS / "pi-mark.png")
    print(
        f"Exported ChatGPT-drawn pi mark to {len(SIZES) + len(STORE_SIZES)} "
        f"platform icons, {SHORTCUT_ICON} ({len(ICO_SIZES)} sizes), icon.icns "
        "and the 512px in-app mark"
    )


if __name__ == "__main__":
    main()
