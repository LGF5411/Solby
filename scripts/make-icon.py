"""Solby app icon: a 9x9 pixel sun on a white disc with a thin grey edge (same family as Lobby's beetle).
Writes build/icon.png (512) and build/icon.ico (16-256). Pixels stay crisp at every size."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw

Y, C, L = (242, 181, 48, 255), (238, 95, 85, 255), (255, 178, 122, 255)  # rays (Lobby's yellow), core, highlight
GRID = [
    "....Y....",
    ".Y.....Y.",
    "...CCC...",
    "..CLCCC..",
    "Y.CCCCC.Y",
    "..CCCCC..",
    "...CCC...",
    ".Y.....Y.",
    "....Y....",
]
PAL = {"Y": Y, "C": C, "L": L}

def draw(size):
    ss = 8
    big = Image.new("RGBA", (size * ss, size * ss), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    pad = max(0.5, size * 0.03) * ss
    edge = max(1.0, size * 0.014) * ss
    d.ellipse([pad, pad, size * ss - pad, size * ss - pad], fill=(214, 209, 222, 255))
    d.ellipse([pad + edge, pad + edge, size * ss - pad - edge, size * ss - pad - edge], fill=(255, 255, 255, 255))
    img = big.resize((size, size), Image.LANCZOS)
    n = len(GRID)
    cell = max(1, int(size * 0.58 / n))
    off = (size - cell * n) // 2
    px = ImageDraw.Draw(img)
    for r, row in enumerate(GRID):
        for c, ch in enumerate(row):
            if ch in PAL:
                x, y = off + c * cell, off + r * cell
                px.rectangle([x, y, x + cell - 1, y + cell - 1], fill=PAL[ch])
    return img

out = Path(sys.argv[1] if len(sys.argv) > 1 else "build")
out.mkdir(parents=True, exist_ok=True)
draw(512).save(out / "icon.png")
sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
imgs = [draw(s) for s in sizes]
imgs[-1].save(out / "icon.ico", sizes=[(s, s) for s in sizes], append_images=imgs[:-1])
# preview sheet
sheet = Image.new("RGBA", (760, 300), (246, 243, 249, 255))
x = 16
for s in (16, 24, 32, 48, 64, 128):
    sheet.alpha_composite(draw(s), (x, 150 - s // 2)); x += s + 24
sheet.alpha_composite(draw(256).resize((256, 256), Image.NEAREST), (x, 22))
sheet.save(out / "icon-preview.png")
print("ok")
