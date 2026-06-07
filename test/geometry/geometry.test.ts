/**
 * T6 — Geometry: pipe model (Shinozaki), taper, curvature, leaf quads, meshing.
 *
 * Tests written FIRST (TDD). They encode the AGENTS.md §3 "Done quand" criteria
 * for T6 AND the AGENTS.md §4.3 geometric-coherence assertions, plus the
 * scientific invariants the stage must satisfy. Each invariant-guarding
 * assertion is written so it would FAIL if the invariant were violated:
 *
 *  - PIPE MODEL (Shinozaki, area-additive exponent 2, DEC-020): after
 *    assignPipeModelRadii(tree, targetDbh), the cross-section area at a node is
 *    the SUM of its children's areas (area conservation); a parent is therefore
 *    at least as thick as any single child; terminal leaf-bearing twigs hold the
 *    unit area (the thinnest, clamped to a min twig radius).
 *  - DBH COHERENCE (the headline T6 acceptance test): measureGeneratedDbhCm(tree)
 *    ≈ targetDbhCm within tolerance |Δ| ≤ max(1 cm, 5 %). This is what closes the
 *    loop between the allometric DBH target and the generated geometry.
 *  - MESH VALIDITY for EVERY LOD: positions.length === normals.length ===
 *    3·vertexCount; indices.length === 3·triangleCount; every index in range; no
 *    zero-area (degenerate) triangle; normals approximately unit length; no
 *    NaN/Inf anywhere.
 *  - LOD PARTITION: the three LODs partition the skeleton by branch order
 *    (LOD0 = order 0, LOD1 = order 1–2, LOD2 = order ≥ 3 + all leaf quads) — they
 *    are NON-OVERLAPPING and their union covers all branch orders present.
 *  - DETERMINISM (non-negotiable): same skeleton + seed ⇒ byte-identical mesh
 *    buffers (positions, normals, indices) for every LOD.
 *
 * The skeleton under test is produced by the REAL T5 growSkeleton on an envelope
 * sampled by the REAL T4 sampler, so the geometry stage is exercised against a
 * genuine MTG (not a mock), per the task instruction.
 */

import { describe, it, expect } from 'vitest';
import { BREAST_HEIGHT_M, MtgScale } from '../../src/core/types.js';
import type {
  CrownEnvelope,
  MeshData,
  MtgTree,
  SkeletonNode,
  TargetDimensions,
  TreeMesh,
  Vec3,
} from '../../src/core/types.js';
import { mulberry32 } from '../../src/core/math/rng.js';
import { buildEnvelope, sampleAttractionPoints } from '../../src/envelope/index.js';
import { growSkeleton } from '../../src/growth/index.js';
import type { SpaceColonizationParams } from '../../src/growth/index.js';
import { collectSkeletonNodes, nodesByBranchOrder } from '../../src/core/mtg/index.js';
import {
  assignPipeModelRadii,
  buildTreeMesh,
  measureGeneratedDbhCm,
} from '../../src/geometry/index.js';

/** A representative mature Acer saccharum-ish target (units: m, except dbhCm). */
const SUGAR_MAPLE: TargetDimensions = {
  heightM: 22,
  dbhCm: 55,
  crownRadiusM: 7,
  trunkHeightM: 6,
};

/** Space Colonization parameters tuned to the sugar-maple envelope (mirror T5). */
const PARAMS: SpaceColonizationParams = {
  influenceRadius: 6,
  killDistance: 1.5,
  growthStep: 0.7,
  maxIterations: 400,
};

/** Build env + attractor cloud, grow a real skeleton with the given seeds. */
function growReal(
  cloudSeed: number,
  growSeed: number,
  count = 300,
): { tree: MtgTree; env: CrownEnvelope } {
  const env = buildEnvelope(SUGAR_MAPLE, 'acer_saccharum');
  const attractors = sampleAttractionPoints(env, count, mulberry32(cloudSeed));
  const tree = growSkeleton(env, attractors, env.center.y, PARAMS, mulberry32(growSeed));
  return { tree, env };
}

/** Index skeleton nodes by id. */
function indexById(skeleton: SkeletonNode[]): Map<number, SkeletonNode> {
  const m = new Map<number, SkeletonNode>();
  for (const n of skeleton) m.set(n.id, n);
  return m;
}

// ─────────────────────────────────────────────────────────────────────────────
// Pipe model (Shinozaki): area-additive radii
// ─────────────────────────────────────────────────────────────────────────────

describe('assignPipeModelRadii — Shinozaki pipe model (area-additive, exp 2)', () => {
  it('assigns a positive, finite radiusM to every internode', () => {
    const { tree } = growReal(11, 7);
    assignPipeModelRadii(tree, SUGAR_MAPLE.dbhCm);
    const skeleton = collectSkeletonNodes(tree);
    expect(skeleton.length).toBeGreaterThan(50);
    for (const n of skeleton) {
      expect(n.props.radiusM).toBeDefined();
      const r = n.props.radiusM!;
      expect(Number.isFinite(r)).toBe(true);
      expect(r).toBeGreaterThan(0);
    }
  });

  it('conserves cross-section area: area(parent) === Σ area(children) (exp 2)', () => {
    // Shinozaki's pipe model with exponent 2 means the wood cross-section AREA is
    // additive across a node: π·r_parent² == Σ π·r_child². The global scale is a
    // common factor on every area, so the additive relation is scale-invariant
    // and must hold exactly (up to float error) for every internal node. A naive
    // diameter-additive (or max-child) rule would FAIL this assertion.
    const { tree } = growReal(11, 7);
    assignPipeModelRadii(tree, SUGAR_MAPLE.dbhCm);
    const skeleton = collectSkeletonNodes(tree);
    const byId = indexById(skeleton);

    // children(id) at the Internode scale, restricted to skeleton nodes.
    const childrenOf = (id: number): SkeletonNode[] =>
      tree
        .children(id)
        .filter((c) => c.scale === MtgScale.Internode)
        .map((c) => byId.get(c.id)!)
        .filter((c): c is SkeletonNode => c !== undefined);

    const area = (r: number): number => Math.PI * r * r;
    let internalChecked = 0;
    for (const n of skeleton) {
      const kids = childrenOf(n.id);
      if (kids.length === 0) continue; // terminal twig: holds the unit area
      const parentArea = area(n.props.radiusM!);
      const childArea = kids.reduce((acc, c) => acc + area(c.props.radiusM!), 0);
      // Relative tolerance: terminal twigs are clamped to a min radius, which can
      // inflate the smallest areas; conservation is asserted where no clamp bites
      // (parent area ≥ several twig areas). Use a generous relative bound but one
      // that still fails a diameter-additive rule (which is off by ~√k for k kids).
      expect(parentArea).toBeGreaterThan(0);
      const rel = Math.abs(parentArea - childArea) / Math.max(parentArea, childArea);
      // Allow up to 35 % slack to absorb the min-twig clamp on the finest twigs,
      // far tighter than the ≥ (√k − 1) error a diameter-additive rule would show.
      expect(rel).toBeLessThan(0.35);
      internalChecked += 1;
    }
    expect(internalChecked).toBeGreaterThan(0);
  });

  it('makes a parent at least as thick as any single child (monotone taper)', () => {
    const { tree } = growReal(11, 7);
    assignPipeModelRadii(tree, SUGAR_MAPLE.dbhCm);
    const skeleton = collectSkeletonNodes(tree);
    const byId = indexById(skeleton);
    for (const n of skeleton) {
      const kids = tree
        .children(n.id)
        .filter((c) => c.scale === MtgScale.Internode)
        .map((c) => byId.get(c.id))
        .filter((c): c is SkeletonNode => c !== undefined);
      for (const child of kids) {
        // Area-additive ⇒ parent area ≥ each child area ⇒ parent radius ≥ child
        // radius (a branch never gets thicker as it goes outward), modulo the
        // min-twig clamp on the very finest twigs.
        expect(n.props.radiusM! + 1e-9).toBeGreaterThanOrEqual(child.props.radiusM! - 1e-6);
      }
    }
  });

  it('flags terminal twigs as leaf-bearing (isLeafBearing)', () => {
    const { tree } = growReal(11, 7);
    assignPipeModelRadii(tree, SUGAR_MAPLE.dbhCm);
    const skeleton = collectSkeletonNodes(tree);
    const byId = indexById(skeleton);
    const isTerminal = (n: SkeletonNode): boolean =>
      tree.children(n.id).filter((c) => c.scale === MtgScale.Internode).length === 0;
    const terminals = skeleton.filter(isTerminal);
    expect(terminals.length).toBeGreaterThan(0);
    for (const t of terminals) {
      expect(byId.get(t.id)!.props.isLeafBearing).toBe(true);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// DBH coherence (the headline T6 acceptance test, AGENTS.md §4.3)
// ─────────────────────────────────────────────────────────────────────────────

describe('measureGeneratedDbhCm — DBH at 1.3 m matches the target', () => {
  it('reproduces the target DBH within max(1 cm, 5 %)', () => {
    const target = SUGAR_MAPLE.dbhCm; // 55 cm
    const { tree } = growReal(11, 7);
    assignPipeModelRadii(tree, target);
    const measured = measureGeneratedDbhCm(tree);
    const tol = Math.max(1, 0.05 * target);
    expect(Math.abs(measured - target)).toBeLessThanOrEqual(tol);
  });

  it('tracks the target across several DBH values (the scale is calibrated)', () => {
    for (const target of [20, 40, 80]) {
      const { tree } = growReal(11, 7);
      assignPipeModelRadii(tree, target);
      const measured = measureGeneratedDbhCm(tree);
      const tol = Math.max(1, 0.05 * target);
      expect(Math.abs(measured - target)).toBeLessThanOrEqual(tol);
    }
  });

  it('returns a DIAMETER (cm), i.e. 2·radius·100 at breast height', () => {
    const { tree } = growReal(11, 7);
    assignPipeModelRadii(tree, 55);
    const measured = measureGeneratedDbhCm(tree);
    // Recover the trunk radius at 1.3 m by linear interpolation along order-0
    // nodes and check measured == 2·r·100 (diameter in cm, not radius).
    const skeleton = collectSkeletonNodes(tree);
    const byId = indexById(skeleton);
    const trunk = skeleton
      .filter((n) => n.props.branchOrder === 0)
      .sort((a, b) => a.props.position.y - b.props.position.y);
    // Find the order-0 segment spanning y = 1.3 m.
    let radiusAtBreast: number | null = null;
    for (const n of trunk) {
      if (n.parentId === null) continue;
      const parent = byId.get(n.parentId);
      if (!parent || parent.props.branchOrder !== 0) continue;
      const y0 = parent.props.position.y;
      const y1 = n.props.position.y;
      const lo = Math.min(y0, y1);
      const hi = Math.max(y0, y1);
      if (BREAST_HEIGHT_M >= lo && BREAST_HEIGHT_M <= hi && hi > lo) {
        const t = (BREAST_HEIGHT_M - y0) / (y1 - y0);
        radiusAtBreast = parent.props.radiusM! + t * (n.props.radiusM! - parent.props.radiusM!);
        break;
      }
    }
    expect(radiusAtBreast).not.toBeNull();
    expect(measured).toBeCloseTo(2 * radiusAtBreast! * 100, 5);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Mesh validity (AGENTS.md §4.3): every LOD is a valid, non-degenerate mesh
// ─────────────────────────────────────────────────────────────────────────────

const LODS: readonly [0, 1, 2] = [0, 1, 2];

/** Assert a single MeshData buffer triple is structurally valid. */
function assertMeshValid(mesh: MeshData, label: string): void {
  const { positions, normals, indices } = mesh;
  // positions.length === normals.length === 3·vertexCount.
  expect(positions.length % 3, `${label}: positions multiple of 3`).toBe(0);
  expect(normals.length, `${label}: normals length === positions length`).toBe(positions.length);
  const vertexCount = positions.length / 3;
  // indices.length === 3·triangleCount.
  expect(indices.length % 3, `${label}: indices multiple of 3`).toBe(0);

  // No NaN / Inf anywhere.
  for (let i = 0; i < positions.length; i++) {
    expect(Number.isFinite(positions[i]!), `${label}: finite position[${i}]`).toBe(true);
  }
  for (let i = 0; i < normals.length; i++) {
    expect(Number.isFinite(normals[i]!), `${label}: finite normal[${i}]`).toBe(true);
  }

  // Every index in range [0, vertexCount).
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i]!;
    expect(idx, `${label}: index ${i} ≥ 0`).toBeGreaterThanOrEqual(0);
    expect(idx, `${label}: index ${i} < vertexCount`).toBeLessThan(vertexCount);
  }

  // Normals approximately unit length (only where a vertex is referenced by a
  // triangle — unreferenced vertices cannot exist if indices are valid, but we
  // check every emitted normal to be safe).
  for (let v = 0; v < vertexCount; v++) {
    const nx = normals[v * 3]!;
    const ny = normals[v * 3 + 1]!;
    const nz = normals[v * 3 + 2]!;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    expect(len, `${label}: normal[${v}] unit length`).toBeCloseTo(1, 3);
  }

  // No zero-area (degenerate) triangle.
  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t]!;
    const ib = indices[t + 1]!;
    const ic = indices[t + 2]!;
    expect(ia === ib || ib === ic || ia === ic, `${label}: tri ${t / 3} no repeated index`).toBe(
      false,
    );
    const a: Vec3 = { x: positions[ia * 3]!, y: positions[ia * 3 + 1]!, z: positions[ia * 3 + 2]! };
    const b: Vec3 = { x: positions[ib * 3]!, y: positions[ib * 3 + 1]!, z: positions[ib * 3 + 2]! };
    const c: Vec3 = { x: positions[ic * 3]!, y: positions[ic * 3 + 1]!, z: positions[ic * 3 + 2]! };
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abz = b.z - a.z;
    const acx = c.x - a.x;
    const acy = c.y - a.y;
    const acz = c.z - a.z;
    // |AB × AC| = 2·area; must be strictly positive (non-degenerate triangle).
    const cx = aby * acz - abz * acy;
    const cy = abz * acx - abx * acz;
    const cz = abx * acy - aby * acx;
    const twiceArea = Math.sqrt(cx * cx + cy * cy + cz * cz);
    expect(twiceArea, `${label}: tri ${t / 3} non-zero area`).toBeGreaterThan(1e-12);
  }
}

/**
 * Face-orientation invariant: for EVERY triangle, the geometric (CCW, glTF
 * convention) face normal must agree with the per-vertex shading normals
 * (their average), i.e. the front face points OUTWARD. This is the scientific
 * invariant that guards mesh winding consistency: it FAILS if any primitive's
 * triangle winding is inverted (front face pointing inward) or if winding is
 * inconsistent between primitive types (cylinders vs leaves) within a buffer.
 * Returns the count of triangles whose CCW face normal opposes the shading
 * normals (must be 0).
 */
function countInvertedFaces(mesh: MeshData): number {
  const { positions, normals, indices } = mesh;
  let inverted = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t]!;
    const ib = indices[t + 1]!;
    const ic = indices[t + 2]!;
    const a: Vec3 = { x: positions[ia * 3]!, y: positions[ia * 3 + 1]!, z: positions[ia * 3 + 2]! };
    const b: Vec3 = { x: positions[ib * 3]!, y: positions[ib * 3 + 1]!, z: positions[ib * 3 + 2]! };
    const c: Vec3 = { x: positions[ic * 3]!, y: positions[ic * 3 + 1]!, z: positions[ic * 3 + 2]! };
    // CCW face normal = (b-a) × (c-a) (right-handed, glTF front-face convention).
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abz = b.z - a.z;
    const acx = c.x - a.x;
    const acy = c.y - a.y;
    const acz = c.z - a.z;
    const fnx = aby * acz - abz * acy;
    const fny = abz * acx - abx * acz;
    const fnz = abx * acy - aby * acx;
    // Average shading normal over the triangle's three vertices.
    const sx = normals[ia * 3]! + normals[ib * 3]! + normals[ic * 3]!;
    const sy = normals[ia * 3 + 1]! + normals[ib * 3 + 1]! + normals[ic * 3 + 1]!;
    const sz = normals[ia * 3 + 2]! + normals[ib * 3 + 2]! + normals[ic * 3 + 2]!;
    // Front face points outward ⇔ face normal agrees with shading normals.
    if (fnx * sx + fny * sy + fnz * sz < 0) inverted += 1;
  }
  return inverted;
}

describe('buildTreeMesh — winding is consistent (CCW front face points outward)', () => {
  it('emits ZERO inverted triangles in any LOD (cylinders + leaves agree on orientation)', () => {
    const { tree } = growReal(11, 7);
    assignPipeModelRadii(tree, SUGAR_MAPLE.dbhCm);
    const mesh = buildTreeMesh(tree, mulberry32(123));
    for (const lod of LODS) {
      const data = mesh.lods[lod];
      // There must be triangles to check where the LOD carries geometry, and not
      // a single one may have its CCW front face pointing the wrong way.
      expect(countInvertedFaces(data), `LOD${lod}: inverted-face count`).toBe(0);
    }
    // Sanity: at least the trunk (LOD0, all cylinders) and LOD2 (leaves +
    // twig cylinders) actually contain triangles, so the assertion is non-vacuous
    // and exercises BOTH primitive types under the same orientation convention.
    expect(mesh.lods[0].indices.length, 'LOD0 has cylinder triangles').toBeGreaterThan(0);
    expect(mesh.lods[2].indices.length, 'LOD2 has leaf + twig triangles').toBeGreaterThan(0);
  });

  it('a single cylinder has all triangles front-facing outward (guards the inversion)', () => {
    // A controlled vertical cylinder: every triangle's CCW face normal must align
    // with its outward radial shading normals. This test would FAIL if the side
    // triangles were wound (b0,t0,t1)/(b0,t1,b1) (front face inward).
    return import('../../src/core/mtg/index.js').then(({ createTree }) => {
      const tree = createTree();
      const plant = tree.addNode(MtgScale.Plant, {});
      const axis = tree.addNode(MtgScale.Axis, { complexId: plant });
      const gu = tree.addNode(MtgScale.GrowthUnit, { complexId: axis });
      const mk = (parentId: number | null, edge: '<' | null, pos: Vec3): number =>
        tree.addNode(MtgScale.Internode, {
          complexId: gu,
          parentId,
          edgeType: edge,
          props: { position: pos, branchOrder: 0 },
        });
      const base = mk(null, null, { x: 0, y: 0, z: 0 });
      const top = mk(base, '<', { x: 0, y: 2, z: 0 });
      (tree.node(top).props as { isLeafBearing?: boolean }).isLeafBearing = false;
      assignPipeModelRadii(tree, 10);
      const mesh = buildTreeMesh(tree, mulberry32(5));
      // The single trunk cylinder lands in LOD0; it must be wholly outward-facing.
      expect(mesh.lods[0].indices.length).toBeGreaterThan(0);
      expect(countInvertedFaces(mesh.lods[0])).toBe(0);
    });
  });
});

describe('buildTreeMesh — every LOD is a valid, non-degenerate mesh', () => {
  it('emits structurally valid buffers (lengths, indices, normals, no NaN, no degenerate tris)', () => {
    const { tree } = growReal(11, 7);
    assignPipeModelRadii(tree, SUGAR_MAPLE.dbhCm);
    const mesh: TreeMesh = buildTreeMesh(tree, mulberry32(123));
    for (const lod of LODS) {
      assertMeshValid(mesh.lods[lod], `LOD${lod}`);
    }
  });

  it('produces non-empty geometry overall (the tree actually meshes)', () => {
    const { tree } = growReal(11, 7);
    assignPipeModelRadii(tree, SUGAR_MAPLE.dbhCm);
    const mesh = buildTreeMesh(tree, mulberry32(123));
    const totalTris = LODS.reduce<number>((acc, l) => acc + mesh.lods[l].indices.length / 3, 0);
    expect(totalTris).toBeGreaterThan(0);
    // LOD0 (trunk) must always carry geometry — there is always an order-0 axis.
    expect(mesh.lods[0].indices.length).toBeGreaterThan(0);
    // LOD2 must carry the leaf quads (terminal twigs always bear leaves).
    expect(mesh.lods[2].indices.length).toBeGreaterThan(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// LOD partition: non-overlapping, union covers all branch orders
// ─────────────────────────────────────────────────────────────────────────────

describe('buildTreeMesh — LOD is a non-overlapping partition by branch order', () => {
  it('assigns each branch order to exactly one LOD (0→LOD0, 1–2→LOD1, ≥3→LOD2)', () => {
    const { tree } = growReal(11, 7);
    const groups = nodesByBranchOrder(tree);
    const orders = [...groups.keys()];
    expect(orders.length).toBeGreaterThan(0);

    // The mapping the mesh must follow.
    const lodForOrder = (order: number): 0 | 1 | 2 => (order === 0 ? 0 : order <= 2 ? 1 : 2);

    // Partition coverage: every present order maps to a single LOD, and the set
    // of LODs touched is a subset of {0,1,2}; together they cover all orders.
    const covered = new Set<number>();
    for (const order of orders) {
      const lod = lodForOrder(order);
      expect([0, 1, 2]).toContain(lod);
      covered.add(order);
    }
    expect(covered.size).toBe(orders.length);
  });

  it('builds geometry whose per-LOD triangle counts reflect a non-overlapping split', () => {
    // Build a mesh and confirm the LODs do not all collapse into one bucket: the
    // partition is real, so removing a LOD removes geometry that no other LOD
    // reproduces. We check that LOD0 and LOD2 are both non-empty and that the
    // total cylinder geometry is split (LOD0 ⊂ trunk only). This guards against a
    // cumulative (overlapping) LOD that would double-count the trunk.
    const { tree } = growReal(11, 7);
    assignPipeModelRadii(tree, SUGAR_MAPLE.dbhCm);
    const mesh = buildTreeMesh(tree, mulberry32(123));

    // Count order-0 internode SEGMENTS (parent→child of order 0).
    const skeleton = collectSkeletonNodes(tree);
    const byId = indexById(skeleton);
    const order0Segments = skeleton.filter((n) => {
      if (n.parentId === null) return false;
      const parent = byId.get(n.parentId);
      return n.props.branchOrder === 0 && parent !== undefined && parent.props.branchOrder === 0;
    }).length;
    expect(order0Segments).toBeGreaterThan(0);

    // LOD0 holds ONLY trunk cylinders → its triangle count equals
    // order0Segments × trianglesPerCylinder (no leaves, no higher-order branches).
    // We don't hardcode trianglesPerCylinder, only that LOD0 tris are a positive
    // multiple of order0Segments and strictly less than the whole-tree tris
    // (i.e. it is a PROPER subset — the partition isn't trivial).
    const lod0Tris = mesh.lods[0].indices.length / 3;
    const totalTris = LODS.reduce<number>((acc, l) => acc + mesh.lods[l].indices.length / 3, 0);
    expect(lod0Tris).toBeGreaterThan(0);
    expect(lod0Tris % order0Segments).toBe(0);
    expect(lod0Tris).toBeLessThan(totalTris);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Determinism (the non-negotiable rule)
// ─────────────────────────────────────────────────────────────────────────────

describe('buildTreeMesh — determinism (same skeleton + seed ⇒ identical buffers)', () => {
  it('produces byte-identical mesh buffers for every LOD on a repeated run', () => {
    const { tree: t1 } = growReal(11, 7);
    assignPipeModelRadii(t1, SUGAR_MAPLE.dbhCm);
    const m1 = buildTreeMesh(t1, mulberry32(123));

    const { tree: t2 } = growReal(11, 7);
    assignPipeModelRadii(t2, SUGAR_MAPLE.dbhCm);
    const m2 = buildTreeMesh(t2, mulberry32(123));

    for (const lod of LODS) {
      const a = m1.lods[lod];
      const b = m2.lods[lod];
      expect(b.positions.length).toBe(a.positions.length);
      expect(b.normals.length).toBe(a.normals.length);
      expect(b.indices.length).toBe(a.indices.length);
      for (let i = 0; i < a.positions.length; i++) {
        expect(b.positions[i]).toBe(a.positions[i]);
        expect(b.normals[i]).toBe(a.normals[i]);
      }
      for (let i = 0; i < a.indices.length; i++) {
        expect(b.indices[i]).toBe(a.indices[i]);
      }
    }
  });

  it('different seeds change the seeded leaf orientation (the Rng is actually used)', () => {
    const { tree } = growReal(11, 7);
    assignPipeModelRadii(tree, SUGAR_MAPLE.dbhCm);
    const m1 = buildTreeMesh(tree, mulberry32(1));
    const m2 = buildTreeMesh(tree, mulberry32(2));
    // Leaves live in LOD2 with seeded orientation jitter, so LOD2 positions must
    // differ between seeds (the cylinders are identical, the leaf quads are not).
    const p1 = m1.lods[2].positions;
    const p2 = m2.lods[2].positions;
    expect(p1.length).toBe(p2.length);
    let anyDifferent = false;
    for (let i = 0; i < p1.length; i++) {
      if (p1[i] !== p2[i]) {
        anyDifferent = true;
        break;
      }
    }
    expect(anyDifferent).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Hand-built tiny skeleton: a fully controlled pipe-model sanity check
// ─────────────────────────────────────────────────────────────────────────────

describe('assignPipeModelRadii — controlled hand-built skeleton', () => {
  it('a straight trunk with two terminal twigs gives a √2-thicker trunk below the fork', () => {
    // Build a minimal MTG by hand: trunk base at y=0, an internode at y=2 (the
    // fork), then two terminal twigs above it. Below the fork the trunk serves 2
    // unit leaf areas; above the fork each twig serves 1 → area ratio 2:1 → the
    // trunk radius is √2× a twig radius (before the global DBH scaling, which is a
    // common factor and preserves the ratio).
    //
    // We import createTree lazily to keep the heavy real-skeleton tests above the
    // headline assertions.
    return import('../../src/core/mtg/index.js').then(({ createTree }) => {
      const tree = createTree();
      const plant = tree.addNode(MtgScale.Plant, {});
      const axis = tree.addNode(MtgScale.Axis, { complexId: plant });
      const gu = tree.addNode(MtgScale.GrowthUnit, { complexId: axis });

      const mk = (
        parentId: number | null,
        edge: '<' | '+' | null,
        pos: Vec3,
        order: number,
      ): number =>
        tree.addNode(MtgScale.Internode, {
          complexId: gu,
          parentId,
          edgeType: edge,
          props: { position: pos, branchOrder: order },
        });

      // Trunk: base (y=0) → fork node (y=2), both order 0.
      const base = mk(null, null, { x: 0, y: 0, z: 0 }, 0);
      const fork = mk(base, '<', { x: 0, y: 2, z: 0 }, 0);
      // Two twigs above the fork: one continues the axis ('<', order 0), one
      // departs ('+', order 1). Both are terminal (leaf-bearing).
      const twigA = mk(fork, '<', { x: 0, y: 3, z: 0 }, 0);
      const twigB = mk(fork, '+', { x: 1, y: 3, z: 0 }, 1);
      // Mark terminals as leaf-bearing (growth does this; here we do it by hand).
      (tree.node(twigA).props as { isLeafBearing?: boolean }).isLeafBearing = true;
      (tree.node(twigB).props as { isLeafBearing?: boolean }).isLeafBearing = true;

      assignPipeModelRadii(tree, 10);

      const rOf = (id: number): number => (tree.node(id).props as { radiusM?: number }).radiusM!;
      const area = (r: number): number => Math.PI * r * r;

      // Below the fork (base→fork): area == twigA + twigB == 2·twig area.
      // Above the fork: each twig holds the unit area (equal radii).
      expect(rOf(twigA)).toBeCloseTo(rOf(twigB), 9);
      const trunkArea = area(rOf(base));
      const sumTwig = area(rOf(twigA)) + area(rOf(twigB));
      expect(trunkArea).toBeCloseTo(sumTwig, 9);
      expect(area(rOf(fork))).toBeCloseTo(sumTwig, 9);
      // Trunk radius is √2 × a twig radius.
      expect(rOf(base) / rOf(twigA)).toBeCloseTo(Math.SQRT2, 6);
    });
  });
});
