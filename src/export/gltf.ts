/**
 * T7 — Hand-written binary glTF 2.0 (GLB) serializer.
 *
 * We write the GLB container by hand (no heavyweight runtime dependency; DEC-002)
 * so the byte layout is fully under our control and therefore deterministic:
 * fixed `asset.generator`, NO wall-clock timestamp, stable ordering everywhere.
 * The same `TreeMesh` + meta always yields a byte-identical `Uint8Array`.
 *
 * Structure produced (AGENTS.md §2, DEC-003 — the LODs are a NON-overlapping
 * partition by branch order, so all three together render the full tree):
 *   - 3 meshes + 3 nodes named Arbor_LOD0 / Arbor_LOD1 / Arbor_LOD2, ALL listed
 *     as children of the single default scene.
 *   - Each non-empty LOD mesh has ONE primitive with POSITION (FLOAT, with exact
 *     componentwise min/max), NORMAL (FLOAT) and indices (UNSIGNED_INT) accessors,
 *     each backed by its own bufferView inside ONE binary buffer (the GLB BIN
 *     chunk). Byte offsets are aligned per the glTF/GLB spec.
 *   - A single neutral PBR metallic-roughness material (no textures).
 *   - If a LOD has 0 triangles we still emit its node (with NO mesh) and never
 *     emit a zero-length / invalid accessor.
 *
 * This file owns the byte-level encoding; {@link ../index.js} exposes the public
 * `exportGlb`. It is the ONLY place in `src/` permitted to do serialization I/O
 * (AGENTS.md §5 — purity isolates effects to export/).
 */

import type { LodLevel, MeshData } from '../core/types.js';

// ── glTF / GLB magic constants ───────────────────────────────────────────────

/** glTF accessor componentType for 32-bit float (POSITION, NORMAL). */
const COMPONENT_TYPE_FLOAT = 5126;
/** glTF accessor componentType for unsigned 32-bit int (triangle indices). */
const COMPONENT_TYPE_UNSIGNED_INT = 5125;
/** bufferView target for vertex attribute data (ARRAY_BUFFER). */
const TARGET_ARRAY_BUFFER = 34962;
/** bufferView target for index data (ELEMENT_ARRAY_BUFFER). */
const TARGET_ELEMENT_ARRAY_BUFFER = 34963;
/** glTF primitive mode for triangles. */
const PRIMITIVE_MODE_TRIANGLES = 4;

/** GLB magic 'glTF' as a little-endian uint32. */
const GLB_MAGIC = 0x46546c67;
/** GLB container version. */
const GLB_VERSION = 2;
/** GLB JSON chunk type 'JSON'. */
const GLB_CHUNK_JSON = 0x4e4f534a;
/** GLB BIN chunk type 'BIN\0'. */
const GLB_CHUNK_BIN = 0x004e4942;

/**
 * Fixed asset.generator string. DELIBERATELY constant (no version, no timestamp):
 * any wall-clock or run-dependent token would break byte-for-byte determinism.
 */
const GENERATOR = 'Arbor Étape 1';

/** The three LOD levels, in stable ascending order (LOD0, LOD1, LOD2). */
const LOD_LEVELS: readonly LodLevel[] = [0, 1, 2];

// ── Minimal structurally-typed glTF JSON shapes (only the fields we emit) ─────

interface GltfAccessor {
  bufferView: number;
  componentType: number;
  count: number;
  type: 'VEC3' | 'SCALAR';
  min?: number[];
  max?: number[];
}

interface GltfBufferView {
  buffer: 0;
  byteOffset: number;
  byteLength: number;
  target: number;
}

interface GltfPrimitive {
  attributes: { POSITION: number; NORMAL: number };
  indices: number;
  material: 0;
  mode: number;
}

interface GltfMesh {
  name: string;
  primitives: GltfPrimitive[];
}

interface GltfNode {
  name: string;
  mesh?: number;
}

interface GltfJson {
  asset: { version: '2.0'; generator: string };
  scene: 0;
  scenes: [{ nodes: number[] }];
  nodes: GltfNode[];
  meshes: GltfMesh[];
  materials: [
    {
      name: string;
      pbrMetallicRoughness: {
        baseColorFactor: [number, number, number, number];
        metallicFactor: number;
        roughnessFactor: number;
      };
      doubleSided: boolean;
    },
  ];
  accessors: GltfAccessor[];
  bufferViews: GltfBufferView[];
  buffers: [{ byteLength: number }];
}

// ── Binary-chunk assembly ────────────────────────────────────────────────────

/**
 * One staged blob of bytes destined for the BIN chunk, with the byte alignment
 * its accessor componentType requires. We stage all blobs first (to compute
 * aligned offsets and the total length), then concatenate.
 */
interface BinBlob {
  bytes: Uint8Array;
  /** Required start alignment (4 for both FLOAT and UNSIGNED_INT here). */
  alignment: number;
}

/** Round `value` up to the next multiple of `alignment`. */
function alignUp(value: number, alignment: number): number {
  const remainder = value % alignment;
  return remainder === 0 ? value : value + (alignment - remainder);
}

/** Pad a byte length to a multiple of 4 (GLB chunks must be 4-byte aligned). */
function pad4(length: number): number {
  return alignUp(length, 4);
}

/** A Float32Array's underlying bytes, copied tightly (offset 0, exact length). */
function floatBytes(values: Float32Array): Uint8Array {
  // Copy into a fresh, tightly-packed buffer so we never depend on the source
  // ArrayBuffer's offset/stride (Float32Array.from in the builder already packs
  // tightly, but this keeps the serializer self-contained and endian-explicit).
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  for (let i = 0; i < values.length; i++) {
    view.setFloat32(i * 4, values[i] as number, true); // little-endian (glTF)
  }
  return out;
}

/** A Uint32Array's underlying bytes, little-endian, tightly packed. */
function uint32Bytes(values: Uint32Array): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  for (let i = 0; i < values.length; i++) {
    view.setUint32(i * 4, values[i] as number, true); // little-endian (glTF)
  }
  return out;
}

/** Exact componentwise min over a flat xyz buffer (for the POSITION accessor). */
function componentMin(positions: Float32Array): [number, number, number] {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    if ((positions[i] as number) < min[0]) min[0] = positions[i] as number;
    if ((positions[i + 1] as number) < min[1]) min[1] = positions[i + 1] as number;
    if ((positions[i + 2] as number) < min[2]) min[2] = positions[i + 2] as number;
  }
  return min;
}

/** Exact componentwise max over a flat xyz buffer (for the POSITION accessor). */
function componentMax(positions: Float32Array): [number, number, number] {
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    if ((positions[i] as number) > max[0]) max[0] = positions[i] as number;
    if ((positions[i + 1] as number) > max[1]) max[1] = positions[i + 1] as number;
    if ((positions[i + 2] as number) > max[2]) max[2] = positions[i + 2] as number;
  }
  return max;
}

/** A LOD is meshable iff it has at least one triangle and matching vertex data. */
function isNonEmpty(mesh: MeshData): boolean {
  return (
    mesh.indices.length > 0 &&
    mesh.positions.length > 0 &&
    mesh.positions.length === mesh.normals.length &&
    mesh.positions.length % 3 === 0
  );
}

/**
 * Build the glTF JSON and the staged BIN blobs from the three LOD meshes.
 *
 * Stable ordering: we iterate LOD0→LOD1→LOD2 and, within each non-empty LOD,
 * emit POSITION, then NORMAL, then indices. Empty LODs contribute a mesh-less
 * node and NO accessors/bufferViews (never an invalid empty accessor).
 */
function buildGltf(lods: Record<LodLevel, MeshData>): { json: GltfJson; blobs: BinBlob[] } {
  const accessors: GltfAccessor[] = [];
  const bufferViews: GltfBufferView[] = [];
  const meshes: GltfMesh[] = [];
  const nodes: GltfNode[] = [];
  const blobs: BinBlob[] = [];

  // Running aligned byte offset within the (final, concatenated) binary buffer.
  let binOffset = 0;

  /** Stage a blob, append its aligned bufferView, return the bufferView index. */
  function pushBufferView(bytes: Uint8Array, target: number): number {
    // Align the START offset for this view's component type (4 bytes here).
    binOffset = alignUp(binOffset, 4);
    bufferViews.push({
      buffer: 0,
      byteOffset: binOffset,
      byteLength: bytes.byteLength,
      target,
    });
    blobs.push({ bytes, alignment: 4 });
    binOffset += bytes.byteLength;
    return bufferViews.length - 1;
  }

  for (const lod of LOD_LEVELS) {
    const mesh = lods[lod];
    const nodeName = `Arbor_LOD${lod}`;

    if (!isNonEmpty(mesh)) {
      // Empty LOD: emit a valid node WITHOUT a mesh; no accessors at all.
      nodes.push({ name: nodeName });
      continue;
    }

    const vertexCount = mesh.positions.length / 3;

    // POSITION accessor (FLOAT VEC3) with exact componentwise min/max.
    const positionView = pushBufferView(floatBytes(mesh.positions), TARGET_ARRAY_BUFFER);
    const positionAccessor = accessors.length;
    accessors.push({
      bufferView: positionView,
      componentType: COMPONENT_TYPE_FLOAT,
      count: vertexCount,
      type: 'VEC3',
      min: componentMin(mesh.positions),
      max: componentMax(mesh.positions),
    });

    // NORMAL accessor (FLOAT VEC3).
    const normalView = pushBufferView(floatBytes(mesh.normals), TARGET_ARRAY_BUFFER);
    const normalAccessor = accessors.length;
    accessors.push({
      bufferView: normalView,
      componentType: COMPONENT_TYPE_FLOAT,
      count: vertexCount,
      type: 'VEC3',
    });

    // Indices accessor (UNSIGNED_INT SCALAR).
    const indexView = pushBufferView(uint32Bytes(mesh.indices), TARGET_ELEMENT_ARRAY_BUFFER);
    const indexAccessor = accessors.length;
    accessors.push({
      bufferView: indexView,
      componentType: COMPONENT_TYPE_UNSIGNED_INT,
      count: mesh.indices.length,
      type: 'SCALAR',
    });

    const meshIndex = meshes.length;
    meshes.push({
      name: nodeName,
      primitives: [
        {
          attributes: { POSITION: positionAccessor, NORMAL: normalAccessor },
          indices: indexAccessor,
          material: 0,
          mode: PRIMITIVE_MODE_TRIANGLES,
        },
      ],
    });
    nodes.push({ name: nodeName, mesh: meshIndex });
  }

  // Total binary buffer length = last aligned offset, padded to 4 for the chunk.
  const bufferByteLength = binOffset;

  const json: GltfJson = {
    asset: { version: '2.0', generator: GENERATOR },
    scene: 0,
    scenes: [{ nodes: nodes.map((_node, i) => i) }],
    nodes,
    meshes,
    materials: [
      {
        name: 'Arbor_NeutralPlaceholder',
        pbrMetallicRoughness: {
          // Neutral mid-grey placeholder; AGENTS.md §0 — esthetics out of scope.
          baseColorFactor: [0.5, 0.5, 0.5, 1],
          metallicFactor: 0,
          roughnessFactor: 1,
        },
        doubleSided: true,
      },
    ],
    accessors,
    bufferViews,
    buffers: [{ byteLength: bufferByteLength }],
  };

  return { json, blobs };
}

// ── GLB container packing ────────────────────────────────────────────────────

/**
 * Pack the staged binary blobs into one contiguous, aligned BIN-chunk payload.
 * Each blob starts at its 4-byte-aligned offset (matching the bufferView offsets
 * computed in {@link buildGltf}); gaps are left as zero padding.
 */
function packBinPayload(blobs: BinBlob[]): Uint8Array {
  let length = 0;
  for (const blob of blobs) {
    length = alignUp(length, blob.alignment);
    length += blob.bytes.byteLength;
  }
  const payload = new Uint8Array(length);
  let offset = 0;
  for (const blob of blobs) {
    offset = alignUp(offset, blob.alignment);
    payload.set(blob.bytes, offset);
    offset += blob.bytes.byteLength;
  }
  return payload;
}

/**
 * Assemble the final GLB byte stream from the JSON and binary payload.
 *
 * Layout (all uint32 little-endian): 12-byte header (magic, version, total
 * length), then the JSON chunk (length, type, padded-with-0x20 UTF-8), then the
 * BIN chunk (length, type, padded-with-0x00 binary). Chunks are 4-byte aligned.
 */
function packGlb(jsonText: string, binPayload: Uint8Array): Uint8Array {
  const jsonBytes = new TextEncoder().encode(jsonText);
  const jsonChunkLength = pad4(jsonBytes.byteLength);
  const binChunkLength = pad4(binPayload.byteLength);

  const totalLength =
    12 + // header
    8 +
    jsonChunkLength + // JSON chunk header + padded body
    8 +
    binChunkLength; // BIN chunk header + padded body

  const out = new Uint8Array(totalLength);
  const view = new DataView(out.buffer);

  // Header.
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, totalLength, true);

  // JSON chunk.
  let cursor = 12;
  view.setUint32(cursor, jsonChunkLength, true);
  view.setUint32(cursor + 4, GLB_CHUNK_JSON, true);
  out.set(jsonBytes, cursor + 8);
  // Pad JSON with spaces (0x20) so trailing bytes are valid whitespace.
  for (let i = jsonBytes.byteLength; i < jsonChunkLength; i++) {
    out[cursor + 8 + i] = 0x20;
  }
  cursor += 8 + jsonChunkLength;

  // BIN chunk (padded with 0x00, which is the spec's required filler).
  view.setUint32(cursor, binChunkLength, true);
  view.setUint32(cursor + 4, GLB_CHUNK_BIN, true);
  out.set(binPayload, cursor + 8);
  // Remaining [binPayload.byteLength, binChunkLength) bytes are already 0.

  return out;
}

/**
 * Serialize the three LOD meshes into a deterministic binary glTF (GLB) byte
 * stream. The buffer URI is omitted (GLB embeds the binary in its BIN chunk).
 */
export function serializeGlb(lods: Record<LodLevel, MeshData>): Uint8Array {
  const { json, blobs } = buildGltf(lods);
  const binPayload = packBinPayload(blobs);

  // Stable JSON serialization: object key order is the insertion order above and
  // never depends on a clock or RNG, so the bytes are reproducible.
  const jsonText = JSON.stringify(json);

  return packGlb(jsonText, binPayload);
}
