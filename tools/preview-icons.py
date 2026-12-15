"""Preview the icon set the way Windows and the app actually show it.

    python tools/preview-icons.py

Writes two sheets next to the platform icons:

* ``preview-sizes.png`` — every ICO size, magnified on both a light and a
  dark surface and again at 1:1, for judging the 16px title-bar rendering.
* ``preview-transparent.png`` — the bare transparent mark (what the app uses)
  over the four backgrounds Pi Workbench can sit on, including the dark one
  where the graphite glyph needs the white badge the UI draws behind it.
"""

from pathlib import Path
import importlib.util
import sys

from PIL import Image, ImageDraw

# The sibling script is named with a hyphen, so it cannot be imported by name;
# load it from its path instead.
_here = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("make_icons", _here / "make-icons.py")
make_icons = importlib.util.module_from_spec(_spec)
sys.modules["make_icons"] = make_icons
_spec.loader.exec_module(make_icons)

OUT = Path(__file__).resolve().parent.parent / "apps" / "desktop" / "src-tauri" / "icons"

LIGHT = (255, 255, 255)
DARK = (30, 31, 36)
PARCHMENT = (245, 238, 219)
SHEET = (246, 246, 248)
INK = (32, 32, 32)
DIM = (110, 112, 120)

SIZES = [16, 20, 24, 32, 48, 64, 128, 256]
MARK_SIZES = [96, 64, 48, 32, 24, 16]


def _cell(size: int) -> int:
    return 3 if size < 128 else 2


def preview_sizes() -> Path:
    """One row per size: magnified on white, magnified on dark, then 1:1."""
    label_w, pad, gap = 46, 10, 14
    zoom_w = max(size * _cell(size) for size in SIZES) + pad * 2
    actual_w = max(SIZES) + pad * 2
    width = pad * 2 + label_w + gap + zoom_w * 2 + gap * 2 + actual_w * 2
    height = pad * 2 + sum(
        max(size * _cell(size), size) + gap for size in SIZES
    )

    sheet = Image.new("RGB", (width, height), SHEET)
    draw = ImageDraw.Draw(sheet)

    zoom_left = pad + label_w + gap
    actual_left = zoom_left + zoom_w * 2 + gap * 2
    column_backgrounds = (
        (zoom_left, LIGHT),
        (zoom_left + zoom_w + gap, DARK),
        (actual_left, LIGHT),
        (actual_left + actual_w + gap, DARK),
    )
    for left, background in column_backgrounds:
        span = actual_w if left >= actual_left else zoom_w
        draw.rounded_rectangle(
            (left, pad, left + span, height - pad), radius=8, fill=background
        )

    row_top = pad
    for size in SIZES:
        icon = make_icons.make_icon(size)
        cell = _cell(size)
        zoom = icon.resize((size * cell, size * cell), Image.NEAREST)
        row_height = max(size * cell, size)
        draw.text((pad, row_top + row_height // 2 - 6), f"{size}px", fill=INK)

        for left in (zoom_left, zoom_left + zoom_w + gap):
            sheet.paste(
                zoom,
                (
                    left + (zoom_w - zoom.width) // 2,
                    row_top + (row_height - zoom.height) // 2,
                ),
                zoom,
            )
        for left in (actual_left, actual_left + actual_w + gap):
            sheet.paste(
                icon,
                (
                    left + (actual_w - size) // 2,
                    row_top + (row_height - size) // 2,
                ),
                icon,
            )
        row_top += row_height + gap

    path = OUT / "preview-sizes.png"
    sheet.save(path)
    print(f"wrote {path} ({sheet.width}x{sheet.height})")
    return path


def preview_transparent() -> Path:
    """The bare mark over white, sidebar, parchment and dark surfaces."""
    pad, gap, label_w = 10, 22, 142
    marks_w = sum(MARK_SIZES) + gap * (len(MARK_SIZES) - 1)
    width = pad * 2 + 12 + label_w + marks_w + 12
    row_h = max(MARK_SIZES) + 26
    rows = (
        ("white #FFFFFF", LIGHT, False),
        ("sidebar #FAFAFD", (250, 250, 253), False),
        ("parchment #F5EEDB", PARCHMENT, False),
        ("dark #1E1F24", DARK, False),
        ("dark + UI badge", DARK, True),
    )
    height = pad * 2 + row_h * len(rows)

    sheet = Image.new("RGB", (width, height), SHEET)
    draw = ImageDraw.Draw(sheet)

    for index, (label, background, badge) in enumerate(rows):
        top = pad + index * row_h
        draw.rounded_rectangle(
            (pad, top, width - pad, top + row_h - gap), radius=8, fill=background
        )
        draw.text((pad + 12, top + (row_h - gap) // 2 - 6), label, fill=DIM)
        x = pad + 12 + label_w
        for size in MARK_SIZES:
            y = top + (row_h - gap - size) // 2
            if badge:
                inset = max(2, round(size * 0.08))
                draw.rounded_rectangle(
                    (x - inset, y - inset, x + size + inset, y + size + inset),
                    radius=max(3, round(size * 0.22)),
                    fill=LIGHT,
                    outline=(228, 229, 230),
                )
            mark = make_icons.make_transparent(size)
            sheet.paste(mark, (x, y), mark)
            x += size + gap

    path = OUT / "preview-transparent.png"
    sheet.save(path)
    print(f"wrote {path} ({sheet.width}x{sheet.height})")
    return path


if __name__ == "__main__":
    preview_sizes()
    preview_transparent()
