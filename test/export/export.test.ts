/**
 * T7 — glTF 2.0 multi-LOD export tests (written FIRST, TDD).
 *
 * These tests encode the AGENTS.md §3 "Done quand" criteria for T7 plus the
 * scientific / structural invariants the exporter MUST hold:
 *
 *   1. ROUND-TRIP VALIDITY: the produced GLB parses back with the independent
 *      `@gltf-transform/core` reader (`new NodeIO().readBinary(uint8)`) with ZERO
 *      errors — i.e. it is a structurally valid binary glTF 2.0 asset.
 *   2. THREE LODs: exactly 3 meshes and 3 nodes named Arbor_LOD0/1/2, ALL
 *      referenced by the default scene (the LODs are a non-overlapping partition,
 *      so together they render the full tree).
 *   3. ACCESSOR FIDELITY: per LOD, the POSITION/NORMAL accessor counts equal the
 *      input vertex count and the indices accessor count equals the input index
 *      count; POSITION min/max equal the exact componentwise bounds of the input
 *      positions. Wrong componentTypes / counts / bounds must fail a test.
 *   4. DETERMINISM (non-negotiable for a procedural generator): two exports of the
 *      same mesh + meta are byte-identical Uint8Arrays; the asset.generator is the
 *      fixed string "Arbor Étape 1" with no wall-clock timestamp.
 *   5. EMPTY-LOD ROBUSTNESS: a LOD with 0 triangles still yields a valid scene
 *      node (with no mesh) — never an invalid/empty accessor.
 *
 * The reader assertions are adversarial: if the writer emitted a malformed header,
 * a misaligned bufferView, a bad accessor componentType, or a dangling
 * mesh/node/scene reference, `readBinary` throws and these tests fail.
 */

import { describe, it, expect } from 'vitest';
import { NodeIO } from '@gltf-transform/core';
import type { MeshData, TreeMesh, SpeciesId } from '../../src/core/types.js';
import { exportGlb } from '../../src/export/index.js';

// ─────────────────────────────────────────────────────────────────────────────
// Fixtures — small, hand-authored, deterministic meshes (no Rng needed here).
// ─────────────────────────────────────────────────────────────────────────────

/** A single axis-aligned triangle with explicit, easy-to-verify min/max. */
function triangle(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): MeshData {
  return {
    positions: Float32Array.from([ax, ay, az, bx, by, bz, cx, cy, cz]),
    normals: Float32Array.from([0, 1, 0, 0, 1, 0, 0, 1, 0]),
    indices: Uint32Array.from([0, 1, 2]),
  };
}

/** An empty mesh (0 vertices, 0 triangles). */
function emptyMesh(): MeshData {
  return {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    indices: new Uint32Array(0),
  };
}

/** A full TreeMesh with three non-empty, distinct LODs. */
function fullTreeMesh(): TreeMesh {
  return {
    lods: {
      0: triangle(-1, 0, -2, 3, 1, 0.5, 0, 5, -1), // trunk-ish, wide bounds
      1: triangle(0.25, 0.5, 0.75, 1, 1, 1, 2, 2, 2),
      2: triangle(-0.5, -0.5, -0.5, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6),
    },
  };
}

const META = { species: 'acer_saccharum' as SpeciesId, seed: 1234 };

/** Componentwise min over a flat xyz Float32Array (mirrors what glTF expects). */
function componentMin(positions: Float32Array): [number, number, number] {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    min[0] = Math.min(min[0], positions[i] as number);
    min[1] = Math.min(min[1], positions[i + 1] as number);
    min[2] = Math.min(min[2], positions[i + 2] as number);
  }
  return min;
}

/** Componentwise max over a flat xyz Float32Array. */
function componentMax(positions: Float32Array): [number, number, number] {
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    max[0] = Math.max(max[0], positions[i] as number);
    max[1] = Math.max(max[1], positions[i + 1] as number);
    max[2] = Math.max(max[2], positions[i + 2] as number);
  }
  return max;
}

/**
 * Decode the JSON chunk of a GLB into its (loosely-typed) glTF object. We assert
 * against these RAW emitted bytes for fields the `@gltf-transform` reader
 * recomputes or overwrites on read (generator, accessor min/max, componentTypes)
 * — otherwise the test would be checking the library, not our serializer.
 */
function decodeGltfJson(glb: Uint8Array): {
  asset: { generator: string; version: string };
  accessors: {
    componentType: number;
    type: string;
    count: number;
    min?: number[];
    max?: number[];
  }[];
  meshes: { primitives: { attributes: Record<string, number>; indices: number }[] }[];
  nodes: { name: string; mesh?: number }[];
} {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLen = dv.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)));
}

// ─────────────────────────────────────────────────────────────────────────────
// GLB container-level checks (header / chunks), independent of the reader.
// ─────────────────────────────────────────────────────────────────────────────

describe('exportGlb — GLB container structure', () => {
  it('emits a valid GLB header: magic "glTF", version 2, length === bytes', () => {
    const glb = exportGlb(fullTreeMesh(), META);
    expect(glb).toBeInstanceOf(Uint8Array);
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    expect(dv.getUint32(0, true)).toBe(0x46546c67); // 'glTF' little-endian magic
    expect(dv.getUint32(4, true)).toBe(2); // glTF version
    expect(dv.getUint32(8, true)).toBe(glb.byteLength); // total length
  });

  it('is 4-byte aligned in total length (GLB spec requires padded chunks)', () => {
    const glb = exportGlb(fullTreeMesh(), META);
    expect(glb.byteLength % 4).toBe(0);
  });

  it('first chunk is JSON (type 0x4E4F534A), second is BIN (type 0x004E4942)', () => {
    const glb = exportGlb(fullTreeMesh(), META);
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    const jsonLen = dv.getUint32(12, true);
    expect(dv.getUint32(16, true)).toBe(0x4e4f534a); // 'JSON'
    expect(jsonLen % 4).toBe(0); // JSON chunk padded to 4 bytes
    const binChunkHeaderOffset = 12 + 8 + jsonLen;
    expect(dv.getUint32(binChunkHeaderOffset + 4, true)).toBe(0x004e4942); // 'BIN\0'
    const binLen = dv.getUint32(binChunkHeaderOffset, true);
    expect(binLen % 4).toBe(0); // BIN chunk padded to 4 bytes
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Round-trip with the independent reader — the core "Done quand" criterion.
// ─────────────────────────────────────────────────────────────────────────────

describe('exportGlb — round-trip with @gltf-transform/core (zero errors)', () => {
  it('parses back with NodeIO().readBinary without throwing', async () => {
    const glb = exportGlb(fullTreeMesh(), META);
    const io = new NodeIO();
    // readBinary throws on any structural error (bad accessor, dangling ref,
    // misaligned bufferView, bad header). Reaching the assertion = zero errors.
    await expect(io.readBinary(glb)).resolves.toBeDefined();
  });

  it('asset.version round-trips as "2.0" through the independent reader', async () => {
    const glb = exportGlb(fullTreeMesh(), META);
    const doc = await new NodeIO().readBinary(glb);
    expect(doc.getRoot().getAsset().version).toBe('2.0');
    // NOTE: the reader stamps its OWN `generator` (glTF-Transform vX) onto the
    // parsed Asset rather than preserving ours, so we assert OUR emitted
    // generator on the raw JSON chunk instead — see the determinism block below.
  });

  it('emits the fixed generator "Arbor Étape 1" in the raw JSON (authoritative bytes)', () => {
    const glb = exportGlb(fullTreeMesh(), META);
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    const jsonLen = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen))) as {
      asset: { generator: string; version: string };
    };
    expect(json.asset.generator).toBe('Arbor Étape 1');
    expect(json.asset.version).toBe('2.0');
  });

  it('has exactly 3 meshes and 3 nodes named Arbor_LOD0/1/2, all in the default scene', async () => {
    const glb = exportGlb(fullTreeMesh(), META);
    const doc = await new NodeIO().readBinary(glb);
    const root = doc.getRoot();

    expect(root.listMeshes()).toHaveLength(3);

    const nodeNames = root
      .listNodes()
      .map((n) => n.getName())
      .sort();
    expect(nodeNames).toEqual(['Arbor_LOD0', 'Arbor_LOD1', 'Arbor_LOD2']);

    const scenes = root.listScenes();
    expect(scenes).toHaveLength(1);
    const sceneNodeNames = scenes[0]!
      .listChildren()
      .map((n) => n.getName())
      .sort();
    expect(sceneNodeNames).toEqual(['Arbor_LOD0', 'Arbor_LOD1', 'Arbor_LOD2']);

    // Default scene is set (so a viewer renders all three LODs together).
    expect(root.getDefaultScene()).toBe(scenes[0]);
  });

  it('every LOD node carries a mesh with one primitive (POSITION, NORMAL, indices)', async () => {
    const glb = exportGlb(fullTreeMesh(), META);
    const doc = await new NodeIO().readBinary(glb);
    for (const node of doc.getRoot().listNodes()) {
      const mesh = node.getMesh();
      expect(mesh, `${node.getName()} should have a mesh`).not.toBeNull();
      const prims = mesh!.listPrimitives();
      expect(prims).toHaveLength(1);
      const prim = prims[0]!;
      expect(prim.getAttribute('POSITION')).not.toBeNull();
      expect(prim.getAttribute('NORMAL')).not.toBeNull();
      expect(prim.getIndices()).not.toBeNull();
    }
  });

  it('uses a single binary buffer for all bufferViews (one GLB BIN chunk)', async () => {
    const glb = exportGlb(fullTreeMesh(), META);
    const doc = await new NodeIO().readBinary(glb);
    expect(doc.getRoot().listBuffers()).toHaveLength(1);
  });

  it('every primitive has a neutral PBR metallic-roughness material with no textures', async () => {
    const glb = exportGlb(fullTreeMesh(), META);
    const doc = await new NodeIO().readBinary(glb);
    for (const mesh of doc.getRoot().listMeshes()) {
      for (const prim of mesh.listPrimitives()) {
        const mat = prim.getMaterial();
        expect(mat, 'primitive should have a material').not.toBeNull();
        expect(mat!.getBaseColorTexture()).toBeNull();
        expect(mat!.getMetallicRoughnessTexture()).toBeNull();
        expect(mat!.getNormalTexture()).toBeNull();
      }
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Accessor fidelity — counts, componentTypes, and exact POSITION bounds.
// ─────────────────────────────────────────────────────────────────────────────

describe('exportGlb — accessor counts, types and POSITION min/max', () => {
  it('POSITION/NORMAL accessor counts == input vertex count; indices count == input index count', async () => {
    const tree = fullTreeMesh();
    const glb = exportGlb(tree, META);
    const doc = await new NodeIO().readBinary(glb);

    const byName = new Map(
      doc
        .getRoot()
        .listNodes()
        .map((n) => [n.getName(), n]),
    );
    const lodOrder: [string, MeshData][] = [
      ['Arbor_LOD0', tree.lods[0]],
      ['Arbor_LOD1', tree.lods[1]],
      ['Arbor_LOD2', tree.lods[2]],
    ];
    for (const [name, data] of lodOrder) {
      const prim = byName.get(name)!.getMesh()!.listPrimitives()[0]!;
      const expectedVerts = data.positions.length / 3;
      const expectedIndices = data.indices.length;
      expect(prim.getAttribute('POSITION')!.getCount()).toBe(expectedVerts);
      expect(prim.getAttribute('NORMAL')!.getCount()).toBe(expectedVerts);
      expect(prim.getIndices()!.getCount()).toBe(expectedIndices);
    }
  });

  it('POSITION min/max equal the exact componentwise bounds of the input positions', async () => {
    const tree = fullTreeMesh();
    const glb = exportGlb(tree, META);
    const doc = await new NodeIO().readBinary(glb);
    const byName = new Map(
      doc
        .getRoot()
        .listNodes()
        .map((n) => [n.getName(), n]),
    );

    const lodOrder: [string, MeshData][] = [
      ['Arbor_LOD0', tree.lods[0]],
      ['Arbor_LOD1', tree.lods[1]],
      ['Arbor_LOD2', tree.lods[2]],
    ];
    for (const [name, data] of lodOrder) {
      const pos = byName.get(name)!.getMesh()!.listPrimitives()[0]!.getAttribute('POSITION')!;
      expect(pos.getMin([0, 0, 0])).toEqual(componentMin(data.positions));
      expect(pos.getMax([0, 0, 0])).toEqual(componentMax(data.positions));
    }
  });

  it('the RAW emitted POSITION accessor carries the exact min/max bounds (guards the bytes, not the reader)', () => {
    // The reader recomputes accessor bounds from data on load, so a wrong emitted
    // min/max would slip past a reader-based check. We therefore assert the bounds
    // that are actually written into the JSON chunk.
    const tree = fullTreeMesh();
    const json = decodeGltfJson(exportGlb(tree, META));
    // POSITION is the first accessor of each non-empty LOD (LOD0/1/2 → indices 0,3,6).
    const positionAccessors = [0, 3, 6].map((i) => json.accessors[i]!);
    const datas: MeshData[] = [tree.lods[0], tree.lods[1], tree.lods[2]];
    positionAccessors.forEach((acc, i) => {
      expect(acc.type).toBe('VEC3');
      expect(acc.componentType).toBe(5126); // FLOAT
      expect(acc.min).toEqual(componentMin(datas[i]!.positions));
      expect(acc.max).toEqual(componentMax(datas[i]!.positions));
    });
  });

  it('the RAW emitted accessors use the correct componentTypes (FLOAT pos/normal, UNSIGNED_INT indices)', () => {
    const json = decodeGltfJson(exportGlb(fullTreeMesh(), META));
    // Per non-empty LOD the accessor triple is [POSITION, NORMAL, indices].
    for (let lod = 0; lod < 3; lod++) {
      const base = lod * 3;
      expect(json.accessors[base]!.componentType).toBe(5126); // POSITION FLOAT
      expect(json.accessors[base]!.type).toBe('VEC3');
      expect(json.accessors[base + 1]!.componentType).toBe(5126); // NORMAL FLOAT
      expect(json.accessors[base + 1]!.type).toBe('VEC3');
      expect(json.accessors[base + 2]!.componentType).toBe(5125); // indices UNSIGNED_INT
      expect(json.accessors[base + 2]!.type).toBe('SCALAR');
    }
  });

  it('readers round-trip the exact POSITION values (UNSIGNED_INT indices, FLOAT positions)', async () => {
    const tree = fullTreeMesh();
    const glb = exportGlb(tree, META);
    const doc = await new NodeIO().readBinary(glb);
    const lod0 = doc
      .getRoot()
      .listNodes()
      .find((n) => n.getName() === 'Arbor_LOD0')!
      .getMesh()!
      .listPrimitives()[0]!;
    const pos = lod0.getAttribute('POSITION')!.getArray();
    expect(Array.from(pos!)).toEqual(Array.from(tree.lods[0].positions));
    const idx = lod0.getIndices()!.getArray();
    expect(Array.from(idx!)).toEqual(Array.from(tree.lods[0].indices));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Determinism — byte-identical output for identical inputs (non-negotiable).
// ─────────────────────────────────────────────────────────────────────────────

describe('exportGlb — determinism', () => {
  it('two exports of the same mesh + meta are byte-identical', () => {
    const a = exportGlb(fullTreeMesh(), META);
    const b = exportGlb(fullTreeMesh(), META);
    expect(a.length).toBe(b.length);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  it('contains no wall-clock timestamp in the generator string', () => {
    const glb = exportGlb(fullTreeMesh(), META);
    // Decode the JSON chunk and assert the generator is the fixed string only.
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    const jsonLen = dv.getUint32(12, true);
    const jsonBytes = glb.subarray(20, 20 + jsonLen);
    const json = JSON.parse(new TextDecoder().decode(jsonBytes)) as {
      asset: { generator: string; version: string };
    };
    expect(json.asset.generator).toBe('Arbor Étape 1');
    expect(json.asset.version).toBe('2.0');
    // No 4-digit year / ISO-ish date sneaking into the generator.
    expect(/\d{4}-\d{2}-\d{2}/.test(json.asset.generator)).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Empty-LOD robustness — a 0-triangle LOD still yields a valid, mesh-less node.
// ─────────────────────────────────────────────────────────────────────────────

describe('exportGlb — empty LOD handling', () => {
  it('an empty middle LOD still produces 3 scene nodes; the empty one has no mesh; no empty accessors', async () => {
    const tree: TreeMesh = {
      lods: {
        0: triangle(0, 0, 0, 1, 0, 0, 0, 1, 0),
        1: emptyMesh(), // <- empty LOD1
        2: triangle(0, 0, 0, -1, 0, 0, 0, -1, 0),
      },
    };
    const glb = exportGlb(tree, META);
    const doc = await new NodeIO().readBinary(glb);
    const root = doc.getRoot();

    // Three nodes still present and scene-referenced.
    const nodeNames = root
      .listNodes()
      .map((n) => n.getName())
      .sort();
    expect(nodeNames).toEqual(['Arbor_LOD0', 'Arbor_LOD1', 'Arbor_LOD2']);
    expect(root.listScenes()[0]!.listChildren()).toHaveLength(3);

    // Only two meshes (the empty LOD contributes no mesh / no accessors).
    expect(root.listMeshes()).toHaveLength(2);

    const emptyNode = root.listNodes().find((n) => n.getName() === 'Arbor_LOD1')!;
    expect(emptyNode.getMesh()).toBeNull();

    // No zero-count accessors anywhere.
    for (const accessor of root.listAccessors()) {
      expect(accessor.getCount()).toBeGreaterThan(0);
    }
  });

  it('all-empty tree still parses, yields 3 mesh-less nodes and a valid (empty-geometry) scene', async () => {
    const tree: TreeMesh = {
      lods: { 0: emptyMesh(), 1: emptyMesh(), 2: emptyMesh() },
    };
    const glb = exportGlb(tree, META);
    const doc = await new NodeIO().readBinary(glb);
    const root = doc.getRoot();
    expect(root.listNodes()).toHaveLength(3);
    expect(root.listMeshes()).toHaveLength(0);
    expect(root.listAccessors()).toHaveLength(0);
    // Two identical all-empty exports remain byte-identical.
    const a = exportGlb(tree, META);
    const b = exportGlb(tree, META);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
});
