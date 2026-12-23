"""Generate a crisp multi-size Windows app icon (icon.png & icon.ico) for Phon Designer."""

from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw

OUT_DIR = Path(__file__).resolve().parents[1] / "build"


def generate_icon() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    size = 512
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded gradient background (sky blue -> indigo)
    grad = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(grad)
    for y in range(size):
        t = y / (size - 1)
        r = int(14 * (1 - t) + 79 * t)
        g = int(165 * (1 - t) + 70 * t)
        b = int(233 * (1 - t) + 229 * t)
        gdraw.line([(0, y), (size, y)], fill=(r, g, b, 255))

    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([16, 16, size - 16, size - 16], radius=112, fill=255)
    img.paste(grad, (0, 0), mask)

    # Stylized iPhone silhouette
    px1, py1, px2, py2 = 148, 72, 364, 440
    draw.rounded_rectangle([px1, py1, px2, py2], radius=44, fill=(12, 14, 24, 235), outline=(255, 255, 255, 210), width=10)
    # Dynamic Island
    draw.rounded_rectangle([222, 92, 290, 112], radius=10, fill=(38, 42, 60, 255))

    # Mini 3x3 organized app grid icons inside the phone screen
    colors = [
        (56, 189, 248, 255),
        (129, 140, 248, 255),
        (52, 211, 153, 255),
        (251, 191, 36, 255),
        (244, 114, 182, 255),
        (167, 139, 250, 255),
        (96, 165, 250, 255),
        (248, 113, 113, 255),
        (45, 212, 191, 255),
    ]
    start_x, start_y = 178, 148
    tile = 44
    gap = 12
    for i, col in enumerate(colors):
        row, column = divmod(i, 3)
        x = start_x + column * (tile + gap)
        y = start_y + row * (tile + gap)
        draw.rounded_rectangle([x, y, x + tile, y + tile], radius=11, fill=col)

    # Dock bar at bottom of phone
    draw.rounded_rectangle([170, 362, 342, 418], radius=22, fill=(255, 255, 255, 55))
    for i in range(4):
        dx = 186 + i * 36
        draw.rounded_rectangle([dx, 376, dx + 26, 402], radius=7, fill=(255, 255, 255, 220))

    png_path = OUT_DIR / "icon.png"
    ico_path = OUT_DIR / "icon.ico"
    img.save(png_path, format="PNG")
    img.save(
        ico_path,
        format="ICO",
        sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)],
    )
    print(f"Generated {png_path} and {ico_path}")


if __name__ == "__main__":
    generate_icon()
