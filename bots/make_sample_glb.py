"""Minimal dependency-free glTF 2.0 binary (.glb) mesh generator in SI meters (+Y up)."""

from __future__ import annotations

import json
import math
import struct
from typing import Iterable


def _pack_mesh_glb(
    positions: list[tuple[float, float, float]],
    normals: list[tuple[float, float, float]],
    indices: list[int],
    color_rgba: tuple[float, float, float, float],
    name: str,
) -> bytes:
    pos_bytes = b"".join(struct.pack("<fff", *p) for p in positions)
    nrm_bytes = b"".join(struct.pack("<fff", *n) for n in normals)
    idx_bytes = b"".join(struct.pack("<H", i) for i in indices)

    # Pad index buffer to 4-byte alignment
    while len(idx_bytes) % 4 != 0:
        idx_bytes += b"\x00"

    bin_blob = pos_bytes + nrm_bytes + idx_bytes
    while len(bin_blob) % 4 != 0:
        bin_blob += b"\x00"

    xs = [p[0] for p in positions]
    ys = [p[1] for p in positions]
    zs = [p[2] for p in positions]

    gltf = {
        "asset": {"version": "2.0", "generator": "pile-sample-glb"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": name}],
        "meshes": [
            {
                "name": name,
                "primitives": [
                    {
                        "attributes": {"POSITION": 0, "NORMAL": 1},
                        "indices": 2,
                        "material": 0,
                    }
                ],
            }
        ],
        "materials": [
            {
                "name": f"{name}_mat",
                "pbrMetallicRoughness": {
                    "baseColorFactor": list(color_rgba),
                    "metallicFactor": 0.15,
                    "roughnessFactor": 0.65,
                },
            }
        ],
        "buffers": [{"byteLength": len(bin_blob)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": len(pos_bytes), "target": 34962},
            {
                "buffer": 0,
                "byteOffset": len(pos_bytes),
                "byteLength": len(nrm_bytes),
                "target": 34962,
            },
            {
                "buffer": 0,
                "byteOffset": len(pos_bytes) + len(nrm_bytes),
                "byteLength": len(indices) * 2,
                "target": 34963,
            },
        ],
        "accessors": [
            {
                "bufferView": 0,
                "componentType": 5126,
                "count": len(positions),
                "type": "VEC3",
                "min": [min(xs), min(ys), min(zs)],
                "max": [max(xs), max(ys), max(zs)],
            },
            {
                "bufferView": 1,
                "componentType": 5126,
                "count": len(normals),
                "type": "VEC3",
            },
            {
                "bufferView": 2,
                "componentType": 5123,
                "count": len(indices),
                "type": "SCALAR",
            },
        ],
    }

    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    while len(json_bytes) % 4 != 0:
        json_bytes += b" "

    total_length = 12 + 8 + len(json_bytes) + 8 + len(bin_blob)
    header = struct.pack("<III", 0x46546C67, 2, total_length)
    json_chunk = struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes
    bin_chunk = struct.pack("<II", len(bin_blob), 0x004E4942) + bin_blob
    return header + json_chunk + bin_chunk


def make_box_glb(
    size: tuple[float, float, float] = (0.4, 0.4, 0.4),
    color: tuple[float, float, float, float] = (0.78, 0.48, 0.22, 1.0),
    name: str = "box_part",
) -> bytes:
    hx, hy, hz = size[0] * 0.5, size[1] * 0.5, size[2] * 0.5
    faces: Iterable[tuple[tuple[float, float, float], list[tuple[float, float, float]]]] = [
        ((0.0, 0.0, 1.0), [(-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz)]),
        ((0.0, 0.0, -1.0), [(hx, -hy, -hz), (-hx, -hy, -hz), (-hx, hy, -hz), (hx, hy, -hz)]),
        ((0.0, 1.0, 0.0), [(-hx, hy, hz), (hx, hy, hz), (hx, hy, -hz), (-hx, hy, -hz)]),
        ((0.0, -1.0, 0.0), [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, -hy, hz), (-hx, -hy, hz)]),
        ((1.0, 0.0, 0.0), [(hx, -hy, hz), (hx, -hy, -hz), (hx, hy, -hz), (hx, hy, hz)]),
        ((-1.0, 0.0, 0.0), [(-hx, -hy, -hz), (-hx, -hy, hz), (-hx, hy, hz), (-hx, hy, -hz)]),
    ]
    positions: list[tuple[float, float, float]] = []
    normals: list[tuple[float, float, float]] = []
    indices: list[int] = []
    for normal, quad in faces:
        base = len(positions)
        positions.extend(quad)
        normals.extend([normal] * 4)
        indices.extend([base, base + 1, base + 2, base, base + 2, base + 3])
    return _pack_mesh_glb(positions, normals, indices, color, name)


def make_pyramid_glb(
    radius: float = 0.25,
    height: float = 0.5,
    sides: int = 5,
    color: tuple[float, float, float, float] = (0.60, 0.73, 0.24, 1.0),
    name: str = "prism_part",
) -> bytes:
    hy = height * 0.5
    apex = (0.0, hy, 0.0)
    ring = [
        (
            radius * math.cos(2.0 * math.pi * i / sides),
            -hy,
            radius * math.sin(2.0 * math.pi * i / sides),
        )
        for i in range(sides)
    ]

    positions: list[tuple[float, float, float]] = []
    normals: list[tuple[float, float, float]] = []
    indices: list[int] = []

    for i in range(sides):
        a = ring[i]
        b = ring[(i + 1) % sides]
        ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
        vx, vy, vz = apex[0] - a[0], apex[1] - a[1], apex[2] - a[2]
        nx = uy * vz - uz * vy
        ny = uz * vx - ux * vz
        nz = ux * vy - uy * vx
        length = math.hypot(nx, ny, nz) or 1.0
        n = (nx / length, ny / length, nz / length)
        base = len(positions)
        positions.extend([a, b, apex])
        normals.extend([n, n, n])
        indices.extend([base, base + 1, base + 2])

    base_center = (0.0, -hy, 0.0)
    for i in range(sides):
        a = ring[(i + 1) % sides]
        b = ring[i]
        base = len(positions)
        positions.extend([base_center, a, b])
        normals.extend([(0.0, -1.0, 0.0)] * 3)
        indices.extend([base, base + 1, base + 2])

    return _pack_mesh_glb(positions, normals, indices, color, name)
