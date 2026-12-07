"""Dependency-free glTF 2.0 binary (.glb) mechanical CAD mesh generator in [1, 1, 1] SI meters (+Y up, +Z forward)."""

from __future__ import annotations

import json
import math
import struct
from typing import Iterable


def _append_box(
    positions: list[tuple[float, float, float]],
    normals: list[tuple[float, float, float]],
    indices: list[int],
    size: tuple[float, float, float],
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> None:
    hx, hy, hz = size[0] * 0.5, size[1] * 0.5, size[2] * 0.5
    cx, cy, cz = center
    faces: Iterable[tuple[tuple[float, float, float], list[tuple[float, float, float]]]] = [
        ((0.0, 0.0, 1.0), [(-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz)]),
        ((0.0, 0.0, -1.0), [(hx, -hy, -hz), (-hx, -hy, -hz), (-hx, hy, -hz), (hx, hy, -hz)]),
        ((0.0, 1.0, 0.0), [(-hx, hy, hz), (hx, hy, hz), (hx, hy, -hz), (-hx, hy, -hz)]),
        ((0.0, -1.0, 0.0), [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, -hy, hz), (-hx, -hy, hz)]),
        ((1.0, 0.0, 0.0), [(hx, -hy, hz), (hx, -hy, -hz), (hx, hy, -hz), (hx, hy, hz)]),
        ((-1.0, 0.0, 0.0), [(-hx, -hy, -hz), (-hx, -hy, hz), (-hx, hy, hz), (-hx, hy, -hz)]),
    ]
    for normal, quad in faces:
        base = len(positions)
        positions.extend((p[0] + cx, p[1] + cy, p[2] + cz) for p in quad)
        normals.extend([normal] * 4)
        indices.extend([base, base + 1, base + 2, base, base + 2, base + 3])


def _append_cylinder(
    positions: list[tuple[float, float, float]],
    normals: list[tuple[float, float, float]],
    indices: list[int],
    r_bottom: float,
    r_top: float,
    length: float,
    axis: str = "y",
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
    sides: int = 16,
) -> None:
    half = length * 0.5
    cx, cy, cz = center

    def to_world(u: float, v: float, w: float) -> tuple[float, float, float]:
        if axis == "x":
            return (cx + v, cy + u, cz + w)
        if axis == "z":
            return (cx + u, cy + w, cz + v)
        return (cx + u, cy + v, cz + w)

    def n_world(u: float, v: float, w: float) -> tuple[float, float, float]:
        ln = math.hypot(u, v, w) or 1.0
        u, v, w = u / ln, v / ln, w / ln
        if axis == "x":
            return (v, u, w)
        if axis == "z":
            return (u, w, v)
        return (u, v, w)

    slope_y = (r_bottom - r_top) / max(1e-5, length)
    for i in range(sides):
        a0 = 2.0 * math.pi * i / sides
        a1 = 2.0 * math.pi * ((i + 1) % sides) / sides
        c0, s0 = math.cos(a0), math.sin(a0)
        c1, s1 = math.cos(a1), math.sin(a1)

        p00 = to_world(r_bottom * c0, -half, r_bottom * s0)
        p10 = to_world(r_bottom * c1, -half, r_bottom * s1)
        p11 = to_world(r_top * c1, half, r_top * s1)
        p01 = to_world(r_top * c0, half, r_top * s0)

        n0 = n_world(c0, slope_y, s0)
        n1 = n_world(c1, slope_y, s1)

        base = len(positions)
        if axis == "x":
            positions.extend([p00, p10, p11, p01])
            normals.extend([n0, n1, n1, n0])
            indices.extend([base, base + 2, base + 1, base, base + 3, base + 2])
        else:
            positions.extend([p10, p00, p01, p11])
            normals.extend([n1, n0, n0, n1])
            indices.extend([base, base + 1, base + 2, base, base + 2, base + 3])

    # Top & bottom caps
    top_c = to_world(0.0, half, 0.0)
    top_n = n_world(0.0, 1.0, 0.0)
    bot_c = to_world(0.0, -half, 0.0)
    bot_n = n_world(0.0, -1.0, 0.0)

    for i in range(sides):
        a0 = 2.0 * math.pi * i / sides
        a1 = 2.0 * math.pi * ((i + 1) % sides) / sides
        t0 = to_world(r_top * math.cos(a0), half, r_top * math.sin(a0))
        t1 = to_world(r_top * math.cos(a1), half, r_top * math.sin(a1))
        b0 = to_world(r_bottom * math.cos(a0), -half, r_bottom * math.sin(a0))
        b1 = to_world(r_bottom * math.cos(a1), -half, r_bottom * math.sin(a1))

        bt = len(positions)
        if axis == "x":
            positions.extend([top_c, t0, t1])
        else:
            positions.extend([top_c, t1, t0])
        normals.extend([top_n] * 3)
        indices.extend([bt, bt + 1, bt + 2])

        bb = len(positions)
        if axis == "x":
            positions.extend([bot_c, b1, b0])
        else:
            positions.extend([bot_c, b0, b1])
        normals.extend([bot_n] * 3)
        indices.extend([bb, bb + 1, bb + 2])


def _pack_mesh_glb(
    positions: list[tuple[float, float, float]],
    normals: list[tuple[float, float, float]],
    indices: list[int],
    color_rgba: tuple[float, float, float, float],
    name: str,
    metallic: float = 0.55,
    roughness: float = 0.38,
) -> bytes:
    pos_bytes = b"".join(struct.pack("<fff", *p) for p in positions)
    nrm_bytes = b"".join(struct.pack("<fff", *n) for n in normals)
    idx_bytes = b"".join(struct.pack("<H", i) for i in indices)

    while len(idx_bytes) % 4 != 0:
        idx_bytes += b"\x00"

    bin_blob = pos_bytes + nrm_bytes + idx_bytes
    while len(bin_blob) % 4 != 0:
        bin_blob += b"\x00"

    xs = [p[0] for p in positions]
    ys = [p[1] for p in positions]
    zs = [p[2] for p in positions]

    gltf = {
        "asset": {"version": "2.0", "generator": "pile-cad-glb"},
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
                    "metallicFactor": metallic,
                    "roughnessFactor": roughness,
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


def make_copper_boiler_glb(name: str = "copper_boiler_chassis") -> bytes:
    """Flanged copper boiler pressure vessel with side rails and front steam spout."""
    pos: list[tuple[float, float, float]] = []
    nrm: list[tuple[float, float, float]] = []
    idx: list[int] = []
    _append_cylinder(pos, nrm, idx, 0.28, 0.28, 0.86, axis="z", center=(0.0, 0.04, 0.0), sides=18)
    _append_cylinder(pos, nrm, idx, 0.31, 0.31, 0.08, axis="z", center=(0.0, 0.04, -0.24), sides=18)
    _append_cylinder(pos, nrm, idx, 0.31, 0.31, 0.08, axis="z", center=(0.0, 0.04, 0.24), sides=18)
    _append_cylinder(pos, nrm, idx, 0.09, 0.06, 0.28, axis="z", center=(0.0, 0.14, 0.50), sides=12)
    _append_box(pos, nrm, idx, (0.62, 0.08, 0.92), center=(0.0, -0.20, 0.0))
    return _pack_mesh_glb(pos, nrm, idx, (0.78, 0.44, 0.20, 1.0), name, metallic=0.72, roughness=0.32)


def make_wheel_bogie_glb(name: str = "forged_wheel_bogie") -> bytes:
    """Forged twin-wheel axle bogie with hub caps and leaf-spring crossbar."""
    pos: list[tuple[float, float, float]] = []
    nrm: list[tuple[float, float, float]] = []
    idx: list[int] = []
    _append_cylinder(pos, nrm, idx, 0.045, 0.045, 0.78, axis="x", center=(0.0, 0.0, 0.0), sides=12)
    _append_cylinder(pos, nrm, idx, 0.22, 0.22, 0.14, axis="x", center=(-0.38, 0.0, 0.0), sides=18)
    _append_cylinder(pos, nrm, idx, 0.22, 0.22, 0.14, axis="x", center=(0.38, 0.0, 0.0), sides=18)
    _append_box(pos, nrm, idx, (0.62, 0.10, 0.16), center=(0.0, 0.08, 0.0))
    return _pack_mesh_glb(pos, nrm, idx, (0.30, 0.33, 0.37, 1.0), name, metallic=0.65, roughness=0.42)


def make_brass_turret_glb(name: str = "brass_whistle_turret") -> bytes:
    """Domed brass steam whistle stack with pressure gauge manifold."""
    pos: list[tuple[float, float, float]] = []
    nrm: list[tuple[float, float, float]] = []
    idx: list[int] = []
    _append_cylinder(pos, nrm, idx, 0.20, 0.16, 0.22, axis="y", center=(0.0, -0.08, 0.0), sides=16)
    _append_cylinder(pos, nrm, idx, 0.08, 0.11, 0.28, axis="y", center=(0.0, 0.14, 0.0), sides=14)
    _append_cylinder(pos, nrm, idx, 0.13, 0.02, 0.14, axis="y", center=(0.0, 0.34, 0.0), sides=14)
    return _pack_mesh_glb(pos, nrm, idx, (0.86, 0.68, 0.24, 1.0), name, metallic=0.82, roughness=0.26)


def make_box_glb(
    size: tuple[float, float, float] = (0.4, 0.4, 0.4),
    color: tuple[float, float, float, float] = (0.78, 0.48, 0.22, 1.0),
    name: str = "box_part",
) -> bytes:
    positions: list[tuple[float, float, float]] = []
    normals: list[tuple[float, float, float]] = []
    indices: list[int] = []
    _append_box(positions, normals, indices, size)
    return _pack_mesh_glb(positions, normals, indices, color, name)


def make_pyramid_glb(
    radius: float = 0.25,
    height: float = 0.5,
    sides: int = 6,
    color: tuple[float, float, float, float] = (0.60, 0.73, 0.24, 1.0),
    name: str = "prism_part",
) -> bytes:
    positions: list[tuple[float, float, float]] = []
    normals: list[tuple[float, float, float]] = []
    indices: list[int] = []
    _append_cylinder(positions, normals, indices, radius, 0.005, height, axis="y", sides=sides)
    return _pack_mesh_glb(positions, normals, indices, color, name)
