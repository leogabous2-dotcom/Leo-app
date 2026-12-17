#!/usr/bin/env python3
"""Draw the Leo PWA icons: blue rounded tile with a white L."""
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "public" / "icons"


def chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def write_png(path: Path, size: int, pixels: bytes) -> None:
    raw = b"".join(b"\x00" + pixels[y * size * 4:(y + 1) * size * 4] for y in range(size))
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    path.write_bytes(png)


def inside_round(x: int, y: int, left: int, right: int, radius: int) -> bool:
    if x < left or y < left or x >= right or y >= right:
        return False
    r = radius
    corners = (
        (left + r, left + r),
        (right - r - 1, left + r),
        (left + r, right - r - 1),
        (right - r - 1, right - r - 1),
    )
    for cx, cy in corners:
        if (x < cx if cx < (left + right) / 2 else x > cx) and (y < cy if cy < (left + right) / 2 else y > cy):
            if (x - cx) ** 2 + (y - cy) ** 2 > r * r:
                return False
    return True


def icon(size: int, maskable: bool) -> bytes:
    bg = (29, 78, 216, 255)
    fg = (255, 255, 255, 255)
    px = bytearray(size * size * 4)
    margin = int(size * (0.12 if maskable else 0))
    radius = int(size * 0.22)
    for y in range(size):
        for x in range(size):
            i = (y * size + x) * 4
            if maskable or inside_round(x, y, margin, size - margin, radius):
                px[i:i + 4] = bytes(bg)
    # White L, kept inside the maskable safe zone.
    thickness = max(1, int(size * 0.11))
    x0 = int(size * 0.32)
    y0 = int(size * 0.26)
    y1 = int(size * 0.74)
    x1 = int(size * 0.70)
    for y in range(y0, y1):
        for x in range(x0, x0 + thickness):
            i = (y * size + x) * 4
            if px[i + 3]:
                px[i:i + 4] = bytes(fg)
    for y in range(y1 - thickness, y1):
        for x in range(x0, x1):
            i = (y * size + x) * 4
            if px[i + 3]:
                px[i:i + 4] = bytes(fg)
    return bytes(px)


def main() -> None:
    ROOT.mkdir(parents=True, exist_ok=True)
    write_png(ROOT / "icon-192.png", 192, icon(192, False))
    write_png(ROOT / "icon-512.png", 512, icon(512, False))
    write_png(ROOT / "icon-maskable-512.png", 512, icon(512, True))


if __name__ == "__main__":
    main()
