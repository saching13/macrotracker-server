"""Original placeholder app art: a white dumbbell on the app's blue (kcal token).

Pure stdlib PNG writer, so it runs in python:3.12-alpine with no packages.
Regenerate (in Docker, from the repo root):
  docker run --rm -u "$(id -u):$(id -g)" -v "$PWD/apps/mobile:/m" python:3.12-alpine \
    python -I /m/scripts/gen-icons.py /m/assets
"""
import struct
import sys
import zlib

BLUE = (0x3F, 0x82, 0xF0)
WHITE = (0xFF, 0xFF, 0xFF)
SS = 4  # supersampling per axis, for smooth rounded corners


def png(path, w, h, rows, alpha):
    raw = b"".join(b"\x00" + bytes(r) for r in rows)

    def chunk(kind, data):
        c = kind + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6 if alpha else 2, 0, 0, 0)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def rrect(x0, y0, x1, y1, r):
    def inside(x, y):
        if x < x0 or x > x1 or y < y0 or y > y1:
            return False
        cx = min(max(x, x0 + r), x1 - r)
        cy = min(max(y, y0 + r), y1 - r)
        return (x - cx) ** 2 + (y - cy) ** 2 <= r * r

    return inside


def dumbbell(size, scale):
    """Shapes on a 1024 grid, scaled about the center."""
    c = 512

    def s(v):
        return (c + (v - c) * scale) * size / 1024

    parts = [
        (300, 487, 724, 537, 12),  # bar
        (250, 352, 310, 672, 22),  # inner plates
        (714, 352, 774, 672, 22),
        (190, 402, 250, 622, 20),  # outer plates
        (774, 402, 834, 622, 20),
        (160, 472, 190, 552, 10),  # collars
        (834, 472, 864, 552, 10),
    ]
    return [rrect(s(a), s(b), s(cc), s(d), r * scale * size / 1024) for a, b, cc, d, r in parts]


def coverage(shapes, x, y):
    hit = 0
    for i in range(SS):
        for j in range(SS):
            px, py = x + (i + 0.5) / SS, y + (j + 0.5) / SS
            if any(f(px, py) for f in shapes):
                hit += 1
    return hit / (SS * SS)


def render(path, size, scale, background):
    shapes = dumbbell(size, scale)
    # Only the dumbbell's bounding box needs sampling.
    lo = int((512 + (160 - 512) * scale) * size / 1024) - 2
    hi = int((512 + (864 - 512) * scale) * size / 1024) + 2
    rows = []
    for y in range(size):
        row = []
        for x in range(size):
            a = coverage(shapes, x, y) if lo <= x <= hi and lo <= y <= hi else 0.0
            if background:
                row += [round(BLUE[k] * (1 - a) + WHITE[k] * a) for k in range(3)]
            else:
                row += [*WHITE, round(255 * a)]
        rows.append(row)
    png(path, size, size, rows, alpha=not background)


if __name__ == "__main__":
    out = sys.argv[1]
    render(f"{out}/icon.png", 1024, 1.0, background=True)  # iOS + legacy Android: opaque
    render(f"{out}/adaptive-icon.png", 1024, 0.78, background=False)  # inside the 66% safe zone
