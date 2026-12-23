"""The app's icon: a falling trend line with its weigh-ins, white on blue.

The current (Flutter) app has the same mark on green; blue tells the two apart
while both are installed. Pure stdlib PNG writer, so it runs in
python:3.12-alpine with no packages. Regenerate (in Docker, from the repo root):
  docker run --rm -u "$(id -u):$(id -g)" -v "$PWD/apps/mobile-macro:/m" python:3.12-alpine \
    python -I /m/scripts/gen-icons.py /m/assets
"""
import math
import struct
import sys
import zlib

TOP = (0x3F, 0x82, 0xF0)
BOTTOM = (0x1D, 0x54, 0xB8)
WHITE = (0xFF, 0xFF, 0xFF)
SS = 4  # supersampling per axis, for smooth edges


def png(path, size, rows, alpha):
    raw = b"".join(b"\x00" + bytes(r) for r in rows)

    def chunk(kind, data):
        c = kind + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6 if alpha else 2, 0, 0, 0)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def curve(n=80):
    """The line, as points on a 1024 grid (a quadratic Bezier)."""
    (x0, y0), (x1, y1), (x2, y2) = (205, 328), (545, 640), (819, 672)
    for i in range(n + 1):
        t = i / n
        a, b, c = (1 - t) ** 2, 2 * t * (1 - t), t * t
        yield a * x0 + b * x1 + c * x2, a * y0 + b * y1 + c * y2


POINTS = list(curve())
DOTS = [(266, 482, 35), (414, 405, 35), (561, 685, 35), (696, 564, 35), (819, 672, 58)]
HALF = 25  # half the line's width


def near_line(x, y):
    for (ax, ay), (bx, by) in zip(POINTS, POINTS[1:]):
        dx, dy = bx - ax, by - ay
        t = min(1.0, max(0.0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
        if math.hypot(x - ax - t * dx, y - ay - t * dy) <= HALF:
            return True
    return False


def inside(x, y):
    return any(math.hypot(x - cx, y - cy) <= r for cx, cy, r in DOTS) or near_line(x, y)


def render(path, size, scale, background):
    def grid(v):
        return 512 + (v * 1024 / size - 512) / scale

    rows = []
    for y in range(size):
        row = []
        for x in range(size):
            gx, gy = grid(x + 0.5), grid(y + 0.5)
            # Only pixels near the mark need sampling.
            hit = 0
            if 150 <= gx <= 900 and 280 <= gy <= 750:
                hit = sum(
                    inside(grid(x + (i + 0.5) / SS), grid(y + (j + 0.5) / SS)) for i in range(SS) for j in range(SS)
                )
            a = hit / (SS * SS)
            if background:
                t = (x + y) / (2 * size)
                row += [round((TOP[k] * (1 - t) + BOTTOM[k] * t) * (1 - a) + WHITE[k] * a) for k in range(3)]
            else:
                row += [*WHITE, round(255 * a)]
        rows.append(row)
    png(path, size, rows, alpha=not background)


if __name__ == "__main__":
    out = sys.argv[1]
    render(f"{out}/icon.png", 1024, 1.0, background=True)  # iOS and older Android: opaque
    render(f"{out}/adaptive-icon.png", 1024, 0.78, background=False)  # inside Android's safe zone
