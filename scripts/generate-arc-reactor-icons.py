#!/usr/bin/env python3
"""Rasterize a crisp cyan Arc Reactor PNG on #07111e using only the Python stdlib."""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
BG = (7, 17, 30)
SIZES = {
    "apple-touch-icon.png": 180,
    "icon-192.png": 192,
    "icon-512.png": 512,
}


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def mix(c0: tuple[int, int, int], c1: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    t = 0.0 if t < 0 else 1.0 if t > 1 else t
    return (
        int(round(lerp(c0[0], c1[0], t))),
        int(round(lerp(c0[1], c1[1], t))),
        int(round(lerp(c0[2], c1[2], t))),
    )


def clamp01(value: float) -> float:
    return 0.0 if value < 0 else 1.0 if value > 1 else value


def coverage(distance: float, width: float) -> float:
    return clamp01(0.5 - distance / max(width, 1e-6))


def ring(dist: float, radius: float, thickness: float) -> float:
    return coverage(abs(dist - radius) - thickness / 2, 1.15)


def disc(dist: float, radius: float) -> float:
    return coverage(dist - radius, 1.15)


def in_triangle(px: float, py: float, ax: float, ay: float, bx: float, by: float, cx: float, cy: float) -> bool:
    v0x, v0y = cx - ax, cy - ay
    v1x, v1y = bx - ax, by - ay
    v2x, v2y = px - ax, py - ay
    dot00 = v0x * v0x + v0y * v0y
    dot01 = v0x * v1x + v0y * v1y
    dot02 = v0x * v2x + v0y * v2y
    dot11 = v1x * v1x + v1y * v1y
    dot12 = v1x * v2x + v1y * v2y
    denom = dot00 * dot11 - dot01 * dot01
    if abs(denom) < 1e-9:
        return False
    inv = 1.0 / denom
    u = (dot11 * dot02 - dot01 * dot12) * inv
    v = (dot00 * dot12 - dot01 * dot02) * inv
    return u >= 0 and v >= 0 and (u + v) <= 1


def coil_hit(px: float, py: float, cx: float, cy: float, scale: float) -> bool:
    dx, dy = px - cx, py - cy
    angle = math.atan2(dy, dx)
    dist = math.hypot(dx, dy)
    inner = 148 * scale
    outer = 188 * scale
    if dist < inner or dist > outer:
        return False
    sector = (angle + math.pi) / (2 * math.pi) * 10
    local = abs(sector - round(sector))
    half = 0.18 + 0.10 * ((dist - inner) / (outer - inner))
    return local < half


def sample(x: float, y: float, size: int) -> tuple[int, int, int]:
    scale = size / 512
    cx = cy = size / 2
    dx, dy = x - cx, y - cy
    dist = math.hypot(dx, dy)
    color = BG

    glow = clamp01(1 - dist / (230 * scale))
    color = mix(color, (18, 62, 92), glow * 0.55)

    outer_ring = ring(dist, 198 * scale, 10 * scale)
    color = mix(color, (29, 111, 150), outer_ring)
    cyan_ring = ring(dist, 176 * scale, 8 * scale)
    color = mix(color, (97, 217, 246), cyan_ring)

    plate = disc(dist, 170 * scale)
    color = mix(color, (10, 28, 46), plate * 0.92)

    if coil_hit(x, y, cx, cy, scale):
        color = mix(color, (126, 231, 255), 0.96)

    inner_ring = ring(dist, 118 * scale, 10 * scale)
    color = mix(color, (78, 200, 234), inner_ring)
    well = disc(dist, 112 * scale)
    color = mix(color, (11, 39, 64), well * 0.95)

    mid_ring = ring(dist, 86 * scale, 6 * scale)
    color = mix(color, (154, 240, 255), mid_ring)
    core_well = disc(dist, 80 * scale)
    color = mix(color, (18, 58, 88), core_well * 0.9)

    core = disc(dist, 54 * scale)
    color = mix(color, (97, 217, 246), core)
    hot = disc(dist, 28 * scale)
    color = mix(color, (233, 253, 255), hot)
    spark = disc(dist, 12 * scale)
    color = mix(color, (255, 255, 255), spark)
    return color


def render(size: int, samples: int = 3) -> bytes:
    rows = []
    step = 1 / samples
    offset = step / 2
    for y in range(size):
        row = bytearray()
        row.append(0)
        for x in range(size):
            r = g = b = 0
            for sy in range(samples):
                for sx in range(samples):
                    pr, pg, pb = sample(x + offset + sx * step, y + offset + sy * step, size)
                    r += pr
                    g += pg
                    b += pb
            count = samples * samples
            row.extend((r // count, g // count, b // count))
        rows.append(bytes(row))
    return b"".join(rows)


def png_chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def write_png(path: Path, size: int, raw: bytes) -> None:
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    payload = b"".join(
        [
            b"\x89PNG\r\n\x1a\n",
            png_chunk(b"IHDR", ihdr),
            png_chunk(b"IDAT", zlib.compress(raw, 9)),
            png_chunk(b"IEND", b""),
        ]
    )
    path.write_bytes(payload)


def main() -> None:
    PUBLIC.mkdir(parents=True, exist_ok=True)
    for name, size in SIZES.items():
        samples = 4 if size <= 192 else 3
        write_png(PUBLIC / name, size, render(size, samples=samples))
        print(f"wrote {PUBLIC / name} ({size}x{size})")


if __name__ == "__main__":
    main()
