"""The JTC1 building chunk format: encoder and reference decoder (docs/04_SCENE_PIPELINE.md s6).

Little-endian throughout. Planar coordinates are integers in units of `quantum_cm` centimetres
(10 = decimetres for chunks), measured in SCENE axes from the tile's south-west corner: the first
value is x - x_sw (east, >= 0 inside the tile), the second is z - z_sw where scene z = -north, so
it is <= 0 inside the tile. Heights and bases are always decimetres.

Header (16 bytes): "JTC1", u16 version, u16 flags (bit 0 = far LOD file), i16 cx, i16 cy,
u16 tileCount, u16 quantum_cm (the spec's reserved field; 10 for chunks).
Directory: tileCount x (u32 bldOffset, u32 bldBytes, u32 roadOffset, u32 roadBytes), offsets from
the start of the file, (0, 0) for an empty block.
"""

from __future__ import annotations

import struct
from dataclasses import dataclass, field

import numpy as np

MAGIC = b"JTC1"
VERSION = 1
FLAG_FAR = 1
HEADER = struct.Struct("<4sHHhhHH")
DIRECTORY_ENTRY = struct.Struct("<IIII")
I16_MAX = 32767

# Building flag bits.
SOURCE_BITS = 0b11  # bits 0-1: 0 curated, 1 mapped, 2 satellite, 3 default
CLASS_SHIFT = 2  # bits 2-4
WALLED_CITY = 1 << 5
HAS_HOLES = 1 << 6

# Road flag bits.
ROAD_BRIDGE = 1 << 0
ROAD_TUNNEL = 1 << 1
ROAD_ONEWAY = 1 << 2
ROAD_PEDESTRIAN = 1 << 3
ROAD_OPTIONAL = 1 << 4  # may be skipped by the Lite tier; written after the others in a tile
ROAD_CONSTRUCTION = 1 << 5

U8, U16, VARINT = 1, 2, 3  # token kinds for the byte packer


def zigzag(values: np.ndarray) -> np.ndarray:
    v = np.asarray(values, dtype=np.int64)
    return ((v << 1) ^ (v >> 63)).astype(np.uint64)


def unzigzag(value: int) -> int:
    return (value >> 1) ^ -(value & 1)


def pack_tokens(values: np.ndarray, kinds: np.ndarray) -> bytes:
    """Serialise a token stream: U8 -> 1 byte, U16 -> 2 bytes little-endian (also used for i16,
    two's complement), VARINT -> unsigned LEB128 (values must already be zig-zagged)."""
    values = np.asarray(values, dtype=np.int64)
    kinds = np.asarray(kinds)
    out = np.zeros((len(values), 5), dtype=np.uint8)
    length = np.zeros(len(values), dtype=np.int64)

    one = kinds == U8
    out[one, 0] = values[one] & 0xFF
    length[one] = 1

    two = kinds == U16
    word = values[two] & 0xFFFF
    out[two, 0] = word & 0xFF
    out[two, 1] = word >> 8
    length[two] = 2

    var = kinds == VARINT
    if var.any():
        if (values[var] < 0).any():
            raise ValueError("varint tokens must be non-negative (zig-zag them first)")
        rest = values[var].astype(np.uint64)
        lens = np.ones(len(rest), dtype=np.int64)
        block = np.zeros((len(rest), 5), dtype=np.uint8)
        for k in range(5):
            low = (rest & np.uint64(0x7F)).astype(np.uint8)
            rest = rest >> np.uint64(7)
            more = rest > 0
            block[:, k] = low | (more.astype(np.uint8) << 7)
            lens = np.maximum(lens, (k + 2) * more)
        if (rest > 0).any():
            raise ValueError("varint over 35 bits")
        out[var] = block
        length[var] = lens

    mask = np.arange(5)[None, :] < length[:, None]
    return out[mask].tobytes()


def vertex_tokens(qcoords: np.ndarray, ring_lengths: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Tokens for rings or polylines: per ring the first vertex as two i16, then zig-zag varint
    deltas (dx, dz) for each following vertex."""
    q = np.asarray(qcoords, dtype=np.int64).reshape(-1, 2)
    lengths = np.asarray(ring_lengths, dtype=np.int64)
    if lengths.sum() != len(q):
        raise ValueError("ring lengths do not add up to the vertex count")
    starts = np.concatenate([[0], np.cumsum(lengths)[:-1]]).astype(np.int64)
    first = np.zeros(len(q), dtype=bool)
    first[starts] = True
    if (np.abs(q[first]) > I16_MAX).any():
        raise ValueError("a first vertex does not fit in i16: the tile or quantum is too large")
    delta = np.diff(q, axis=0, prepend=q[:1])
    values = np.where(first[:, None], q, zigzag(delta).astype(np.int64))
    kinds = np.where(np.broadcast_to(first[:, None], q.shape), U16, VARINT)
    return values.ravel(), kinds.ravel()


def encode_buildings(
    height_dm: np.ndarray,
    base_dm: np.ndarray,
    flags: np.ndarray,
    roof: np.ndarray,
    ring_counts: np.ndarray,
    ring_lengths: np.ndarray,
    qcoords: np.ndarray,
) -> bytes:
    """One tile's buildings block. `ring_counts[i]` rings for building i (outer first, then
    holes); `ring_lengths` per ring; `qcoords` all vertices, quantised, rings not closed."""
    n = len(height_dm)
    ring_counts = np.asarray(ring_counts, dtype=np.int64)
    ring_lengths = np.asarray(ring_lengths, dtype=np.int64)
    if n == 0:
        return b""
    if len(ring_counts) != n or ring_counts.sum() != len(ring_lengths):
        raise ValueError("ring counts do not match the buildings")
    if (ring_lengths < 3).any() or (ring_lengths > 255).any():
        raise ValueError("every ring needs 3 to 255 vertices")
    if (ring_counts - 1 > 255).any():
        raise ValueError("more than 255 holes in a building")
    ring_starts = np.concatenate([[0], np.cumsum(ring_counts)[:-1]])
    outer = ring_lengths[ring_starts]
    flags = (np.asarray(flags, dtype=np.int64) & ~HAS_HOLES) | np.where(
        ring_counts > 1, HAS_HOLES, 0
    )
    for name, array, top in (("height", height_dm, 65535), ("base", base_dm, 65535)):
        if (np.asarray(array) < 0).any() or (np.asarray(array) > top).any():
            raise ValueError(f"{name} out of the u16 range")

    parts = [
        struct.pack("<II", n, int(ring_lengths.sum())),
        outer.astype(np.uint8).tobytes(),
        np.asarray(height_dm, dtype="<u2").tobytes(),
        np.asarray(base_dm, dtype="<u2").tobytes(),
        flags.astype(np.uint8).tobytes(),
        np.asarray(roof, dtype="<u2").tobytes(),
    ]
    holed = np.flatnonzero(ring_counts > 1)
    if len(holed):
        hole_bytes = bytearray()
        for i in holed:
            start, count = ring_starts[i], ring_counts[i]
            hole_bytes.append(count - 1)
            hole_bytes.extend(ring_lengths[start + 1 : start + count].astype(np.uint8).tobytes())
        parts.append(bytes(hole_bytes))
    parts.append(pack_tokens(*vertex_tokens(qcoords, ring_lengths)))
    return b"".join(parts)


def encode_roads(
    cls: np.ndarray,
    width: np.ndarray,
    flags: np.ndarray,
    level: np.ndarray,
    point_counts: np.ndarray,
    qcoords: np.ndarray,
) -> bytes:
    """One tile's roads block. Per road: u8 class, u8 width (units of 0.2 m), u8 flags, i8 level,
    u16 nPts, first point i16 x, i16 z, then zig-zag varint deltas."""
    counts = np.asarray(point_counts, dtype=np.int64)
    if len(counts) == 0:
        return b""
    if (counts < 2).any() or (counts > 65535).any():
        raise ValueError("every road needs 2 to 65535 points")
    vt_values, vt_kinds = vertex_tokens(qcoords, counts)
    per_road = 5 + 2 * counts
    starts = np.concatenate([[0], np.cumsum(per_road)[:-1]])
    total = int(per_road.sum())
    values = np.zeros(total, dtype=np.int64)
    kinds = np.zeros(total, dtype=np.int64)
    head_values = np.column_stack(
        [
            np.asarray(cls, dtype=np.int64),
            np.asarray(width, dtype=np.int64),
            np.asarray(flags, dtype=np.int64),
            np.asarray(level, dtype=np.int64) & 0xFF,
            counts,
        ]
    )
    head_pos = starts[:, None] + np.arange(5)[None, :]
    values[head_pos] = head_values
    kinds[head_pos] = np.array([U8, U8, U8, U8, U16])[None, :]
    road_of_token = np.repeat(np.arange(len(counts)), 2 * counts)
    first_token = np.cumsum(2 * counts) - 2 * counts  # where each road's tokens start in vt_*
    vertex_pos = starts[road_of_token] + 5 + np.arange(len(vt_values)) - first_token[road_of_token]
    values[vertex_pos] = vt_values
    kinds[vertex_pos] = vt_kinds
    return struct.pack("<I", len(counts)) + pack_tokens(values, kinds)


def encode_file(
    cx: int,
    cy: int,
    blocks: list[tuple[bytes, bytes]],
    flags: int = 0,
    quantum_cm: int = 10,
) -> bytes:
    """Header, tile directory, then each tile's buildings block and roads block."""
    offset = HEADER.size + DIRECTORY_ENTRY.size * len(blocks)
    directory, body = [], []
    for buildings, roads in blocks:
        entry = []
        for block in (buildings, roads):
            entry += [offset, len(block)] if block else [0, 0]
            offset += len(block)
            body.append(block)
        directory.append(DIRECTORY_ENTRY.pack(*entry))
    header = HEADER.pack(MAGIC, VERSION, flags, cx, cy, len(blocks), quantum_cm)
    return header + b"".join(directory) + b"".join(body)


# ---- reference decoder (tests and validate_scene.py; the browser has its own) ----


@dataclass
class Header:
    version: int
    flags: int
    cx: int
    cy: int
    tile_count: int
    quantum_cm: int


@dataclass
class TileBuildings:
    height_dm: np.ndarray
    base_dm: np.ndarray
    flags: np.ndarray
    roof: np.ndarray
    rings: list[list[np.ndarray]] = field(default_factory=list)  # per building: outer, holes


@dataclass
class TileRoads:
    cls: np.ndarray
    width: np.ndarray
    flags: np.ndarray
    level: np.ndarray
    lines: list[np.ndarray] = field(default_factory=list)


def _read_varint(data: bytes, pos: int) -> tuple[int, int]:
    result = shift = 0
    while True:
        byte = data[pos]
        pos += 1
        result |= (byte & 0x7F) << shift
        if byte < 0x80:
            return result, pos
        shift += 7


def _read_line(data: bytes, pos: int, count: int) -> tuple[np.ndarray, int]:
    x, z = struct.unpack_from("<hh", data, pos)
    pos += 4
    points = [(x, z)]
    for _ in range(count - 1):
        dx, pos = _read_varint(data, pos)
        dz, pos = _read_varint(data, pos)
        x += unzigzag(dx)
        z += unzigzag(dz)
        points.append((x, z))
    return np.array(points, dtype=np.int64), pos


def decode_buildings(data: bytes) -> TileBuildings:
    n, nv = struct.unpack_from("<II", data, 0)
    pos = 8
    outer = np.frombuffer(data, np.uint8, n, pos).astype(np.int64)
    pos += n
    height = np.frombuffer(data, "<u2", n, pos)
    pos += 2 * n
    base = np.frombuffer(data, "<u2", n, pos)
    pos += 2 * n
    flags = np.frombuffer(data, np.uint8, n, pos)
    pos += n
    roof = np.frombuffer(data, "<u2", n, pos)
    pos += 2 * n
    holes: dict[int, list[int]] = {}
    for i in np.flatnonzero(flags & HAS_HOLES):
        count = data[pos]
        holes[int(i)] = list(data[pos + 1 : pos + 1 + count])
        pos += 1 + count
    rings, seen = [], 0
    for i in range(n):
        lengths = [int(outer[i])] + holes.get(i, [])
        building = []
        for length in lengths:
            ring, pos = _read_line(data, pos, length)
            building.append(ring)
            seen += length
        rings.append(building)
    if seen != nv or pos != len(data):
        raise ValueError(
            f"buildings block is inconsistent: {seen} vertices of {nv}, {pos} bytes of {len(data)}"
        )
    return TileBuildings(height, base, flags, roof, rings)


def decode_roads(data: bytes) -> TileRoads:
    (n,) = struct.unpack_from("<I", data, 0)
    pos = 4
    cls, width, flags, level, lines = [], [], [], [], []
    for _ in range(n):
        c, w, f, lv, count = struct.unpack_from("<BBBbH", data, pos)
        pos += 6
        line, pos = _read_line(data, pos, count)
        cls.append(c)
        width.append(w)
        flags.append(f)
        level.append(lv)
        lines.append(line)
    if pos != len(data):
        raise ValueError("roads block has trailing bytes")
    return TileRoads(
        np.array(cls, np.uint8),
        np.array(width, np.uint8),
        np.array(flags, np.uint8),
        np.array(level, np.int8),
        lines,
    )


def decode_file(data: bytes) -> tuple[Header, list[tuple[TileBuildings | None, TileRoads | None]]]:
    magic, version, flags, cx, cy, tile_count, quantum = HEADER.unpack_from(data, 0)
    if magic != MAGIC or version != VERSION:
        raise ValueError("not a JTC1 version 1 file")
    tiles = []
    for t in range(tile_count):
        b_off, b_len, r_off, r_len = DIRECTORY_ENTRY.unpack_from(
            data, HEADER.size + DIRECTORY_ENTRY.size * t
        )
        buildings = decode_buildings(data[b_off : b_off + b_len]) if b_len else None
        roads = decode_roads(data[r_off : r_off + r_len]) if r_len else None
        tiles.append((buildings, roads))
    return Header(version, flags, cx, cy, tile_count, quantum), tiles


def rgb565(rgb: np.ndarray) -> np.ndarray:
    """8-bit RGB -> RGB565, rounding to the nearest level (not truncating)."""
    rgb = np.asarray(rgb, dtype=np.int64)
    r = (rgb[..., 0] * 31 + 127) // 255
    g = (rgb[..., 1] * 63 + 127) // 255
    b = (rgb[..., 2] * 31 + 127) // 255
    return ((r << 11) | (g << 5) | b).astype(np.uint16)


def rgb565_to_rgb(value: np.ndarray) -> np.ndarray:
    value = np.asarray(value, dtype=np.uint16)
    r = (value >> 11) & 0x1F
    g = (value >> 5) & 0x3F
    b = value & 0x1F
    return np.stack([(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)], axis=-1)
