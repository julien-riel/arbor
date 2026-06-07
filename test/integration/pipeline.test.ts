/**
 * T8 — End-to-end pipeline integration tests (written FIRST, TDD).
 *
 * These are the CROSS-CUTTING tests that guard the whole `species + context →
 * GLB` pipeline (`src/index.ts`). They encode the AGENTS.md §3 "Done quand" of
 * T8 plus the two transversal, NON-NEGOTIABLE invariants of a procedural
 * generator:
 *
 *   1. DETERMINISM (AGENTS.md §4.4, the single most important invariant):
 *      `generateGlb(opts)` twice with the SAME seed ⇒ byte-identical Uint8Array;
 *      a DIFFERENT seed ⇒ different bytes. A non-deterministic stage anywhere in
 *      the pipeline (unseeded randomness, a forgotten fork, a clock) makes this
 *      fail — that is exactly what it guards.
 *   2. END-TO-END VALIDITY for all 3 MVP species: `generateTree` yields a
 *      non-empty skeleton and a structurally valid mesh, and `generateGlb`
 *      produces a GLB that the independent `@gltf-transform/core` reader parses
 *      with ZERO errors (a real glTF 2.0 asset).
 *   3. DBH COHERENCE at the pipeline level (closes the Tallo→geometry loop):
 *      `measureGeneratedDbhCm(tree)` ≈ `dimensions.dbhCm` within tolerance — the
 *      generated trunk diameter at breast height matches the allometric target.
 *   4. BOTANICAL SANITY: the resolved dimensions for each species sit inside the
 *      T3 literature envelopes (the same bounds the allometry phase asserts), so
 *      a regression in the allometry model fails here too.
 *
 * The trees are kept modest (small explicit target DBH ⇒ small crown ⇒ few
 * attractors) so the whole suite runs well inside the 30 s timeout.
 */
import { describe, it, expect } from 'vitest';
import { NodeIO } from '@gltf-transform/core';
import {
  generateTree,
  generateGlb,
  MtgScale,
  measureGeneratedDbhCm,
  BREAST_HEIGHT_M,
} from '../../src/index.js';
import type { GenerateOptions, GeneratedTree, SpeciesId } from '../../src/index.js';

const SPECIES: SpeciesId[] = ['acer_saccharum', 'acer_saccharinum', 'tilia_americana'];

/**
 * Modest, fast-to-grow options for one species: an explicit small target DBH
 * keeps the crown (hence the attractor cloud and skeleton) small so the suite
 * stays well within the 30 s timeout while still exercising the full pipeline.
 */
function smallOpts(species: SpeciesId, seed = 7): GenerateOptions {
  return { species, context: { targetDbhCm: 22 }, seed };
}

/**
 * Literature-grounded "mature" envelopes (mirrors the T3 allometry test bounds,
 * silvics of North America / Farrar). A generated mature tree outside these
 * means the allometric model regressed.
 */
const MATURE_BOUNDS: Record<
  SpeciesId,
  { height: [number, number]; dbh: [number, number]; crownRadius: [number, number] }
> = {
  acer_saccharum: { height: [16, 37], dbh: [25, 100], crownRadius: [4, 16] },
  acer_saccharinum: { height: [15, 35], dbh: [25, 120], crownRadius: [3.5, 20] },
  tilia_americana: { height: [15, 37], dbh: [25, 100], crownRadius: [4, 14] },
};

/** Count Internode-scale skeleton nodes in a generated tree. */
function skeletonNodeCount(generated: GeneratedTree): number {
  return generated.tree.nodesAtScale(MtgScale.Internode).length;
}

/** Total triangle count across the three LOD meshes. */
function totalTriangles(generated: GeneratedTree): number {
  const { lods } = generated.mesh;
  return (lods[0].indices.length + lods[1].indices.length + lods[2].indices.length) / 3;
}

/**
 * Assert one MeshData is internally well-formed (glTF-ready layout), independent
 * of the exporter: matched buffer lengths, in-range indices, finite values.
 */
function assertValidMeshData(positions: Float32Array, normals: Float32Array, indices: Uint32Array) {
  // positions.length === normals.length === 3·vertexCount
  expect(positions.length % 3).toBe(0);
  expect(normals.length).toBe(positions.length);
  // indices.length === 3·triangleCount
  expect(indices.length % 3).toBe(0);
  const vertexCount = positions.length / 3;
  for (const v of positions) expect(Number.isFinite(v)).toBe(true);
  for (const v of normals) expect(Number.isFinite(v)).toBe(true);
  for (const idx of indices) {
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(idx).toBeLessThan(vertexCount);
  }
}

describe('T8 end-to-end pipeline — determinism (transversal, NON-NEGOTIABLE)', () => {
  it('generateGlb is byte-identical for two runs with the same seed', () => {
    const opts = smallOpts('acer_saccharum', 123);
    const a = generateGlb(opts);
    const b = generateGlb(opts);
    expect(a.length).toBe(b.length);
    expect(a.length).toBeGreaterThan(0);
    // Byte-for-byte equality is the strongest determinism assertion.
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  it('a different seed yields different bytes (the seed actually drives the output)', () => {
    const base = generateGlb(smallOpts('acer_saccharum', 1));
    const other = generateGlb(smallOpts('acer_saccharum', 2));
    // Same species + same context, only the seed differs → the procedural
    // randomness must make the byte streams differ (else the seed is ignored).
    const sameLength = base.length === other.length;
    const identical = sameLength && Buffer.from(base).equals(Buffer.from(other));
    expect(identical).toBe(false);
  });

  it('generateTree is deterministic in its measured DBH and node count for a fixed seed', () => {
    const opts = smallOpts('tilia_americana', 99);
    const a = generateTree(opts);
    const b = generateTree(opts);
    expect(skeletonNodeCount(a)).toBe(skeletonNodeCount(b));
    expect(a.attractionPointCount).toBe(b.attractionPointCount);
    expect(measureGeneratedDbhCm(a.tree)).toBeCloseTo(measureGeneratedDbhCm(b.tree), 9);
  });
});

describe('T8 end-to-end pipeline — all 3 MVP species generate valid output', () => {
  for (const species of SPECIES) {
    it(`${species}: generateTree gives a non-empty skeleton and a valid mesh`, () => {
      const generated = generateTree(smallOpts(species));

      // Non-empty skeleton: the growth actually colonized the crown.
      expect(skeletonNodeCount(generated)).toBeGreaterThan(2);
      expect(generated.attractionPointCount).toBeGreaterThan(0);

      // A real, non-degenerate mesh exists.
      expect(totalTriangles(generated)).toBeGreaterThan(0);

      // Each LOD partition is itself a valid MeshData.
      for (const lod of [0, 1, 2] as const) {
        const m = generated.mesh.lods[lod];
        assertValidMeshData(m.positions, m.normals, m.indices);
      }

      // Trunk (order 0) must exist so DBH is well-defined.
      const orders = new Set(
        generated.tree
          .nodesAtScale(MtgScale.Internode)
          .map((n) => (n.props as { branchOrder: number }).branchOrder),
      );
      expect(orders.has(0)).toBe(true);

      // Envelope/dimension provenance is carried through.
      expect(generated.species).toBe(species);
      expect(generated.dimensions.dbhCm).toBeGreaterThan(0);
    });

    it(`${species}: generateGlb yields a GLB the @gltf-transform reader parses with 0 errors`, async () => {
      const glb = generateGlb(smallOpts(species));
      expect(glb.length).toBeGreaterThan(0);

      // Independent reader: throws on any structural error (bad header, dangling
      // accessor/mesh/node/scene reference, misaligned bufferView…).
      const doc = await new NodeIO().readBinary(glb);
      const root = doc.getRoot();

      // glTF 2.0 asset with exactly one scene and three scene-referenced LOD nodes.
      expect(root.getAsset().version).toBe('2.0');
      const scenes = root.listScenes();
      expect(scenes.length).toBe(1);
      const scene = root.getDefaultScene() ?? scenes[0]!;
      expect(scene.listChildren().length).toBe(3);
      const names = scene
        .listChildren()
        .map((n) => n.getName())
        .sort();
      expect(names).toEqual(['Arbor_LOD0', 'Arbor_LOD1', 'Arbor_LOD2']);
    });
  }
});

describe('T8 end-to-end pipeline — DBH coherence (Tallo→geometry loop closed)', () => {
  for (const species of SPECIES) {
    it(`${species}: measured DBH at ${BREAST_HEIGHT_M} m ≈ allometric target DBH`, () => {
      const generated = generateTree(smallOpts(species));
      const measured = measureGeneratedDbhCm(generated.tree);
      const target = generated.dimensions.dbhCm;
      // The pipe model calibrates a global scale so the trunk diameter at breast
      // height equals the target exactly; allow a small relative tolerance for
      // the linear interpolation across the breast-height segment.
      expect(measured).toBeGreaterThan(0);
      const relErr = Math.abs(measured - target) / target;
      expect(relErr).toBeLessThan(0.05);
    });
  }
});

describe('T8 end-to-end pipeline — botanical sanity (dims within T3 envelopes)', () => {
  for (const species of SPECIES) {
    it(`${species}: mature dimensions sit inside the literature envelope`, () => {
      // Default "mature" context (no explicit DBH) → the allometric p90 mapping.
      const generated = generateTree({ species, context: { maturity: 'mature' }, seed: 5 });
      const { heightM, dbhCm, crownRadiusM, trunkHeightM } = generated.dimensions;
      const bounds = MATURE_BOUNDS[species];

      expect(heightM).toBeGreaterThanOrEqual(bounds.height[0]);
      expect(heightM).toBeLessThanOrEqual(bounds.height[1]);
      expect(dbhCm).toBeGreaterThanOrEqual(bounds.dbh[0]);
      expect(dbhCm).toBeLessThanOrEqual(bounds.dbh[1]);
      expect(crownRadiusM).toBeGreaterThanOrEqual(bounds.crownRadius[0]);
      expect(crownRadiusM).toBeLessThanOrEqual(bounds.crownRadius[1]);

      // Clear bole is a strict fraction of total height (crown sits above it).
      expect(trunkHeightM).toBeGreaterThan(0);
      expect(trunkHeightM).toBeLessThan(heightM);

      // Envelope top sits at the total height; its base at the clear-bole height.
      const env = generated.envelope;
      expect(env.center.y + env.radii.y).toBeCloseTo(heightM, 6);
      expect(env.center.y - env.radii.y).toBeCloseTo(trunkHeightM, 6);
    });
  }
});
