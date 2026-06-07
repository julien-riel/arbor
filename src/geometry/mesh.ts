/**
 * T6 — Meshing: generalized cylinders for internode segments + leaf quads,
 * partitioned into the three non-overlapping LOD meshes (AGENTS.md §2, DEC-003).
 *
 * For every internode SEGMENT (an intra-scale parent→child pair) we emit a
 * generalized cylinder (frustum) that tapers from the parent radius to the child
 * radius, with a fixed number of radial segments. Each leaf-bearing terminal
 * twig gets a small leaf quad (two triangles) with a seeded orientation jitter
 * (the ONLY use of the Rng here, so the mesh is deterministic for a fixed seed).
 *
 * LOD partition (non-overlapping, by branch order of the distal node):
 *   LOD0 = trunk / main axis      (branchOrder 0)
 *   LOD1 = branches of order 1–2
 *   LOD2 = terminal twigs (order ≥ 3) + ALL leaf quads
 * Their union is the complete tree with no overlapping geometry, so the export
 * (T7) can place all three as distinct, scene-referenced glTF meshes.
 *
 * Mesh validity guarantees (asserted by the tests): positions.length ===
 * normals.length === 3·vertexCount; indices.length === 3·triangleCount; every
 * index in range; unit-length normals; no zero-area triangle; no NaN/Inf.
 */

import type { LodLevel, MtgTree, Rng, SkeletonNode, TreeMesh, Vec3 } from '../core/types.js';
import { MtgScale } from '../core/types.js';
import { collectSkeletonNodes } from '../core/mtg/index.js';
import { add, cross, length, normalize, scale, sub, vec3 } from '../core/math/vec3.js';
import { MeshBuilder } from './mesh-builder.js';
import { addLeafQuad } from './leaves.js';

/**
 * Number of radial segments around each generalized cylinder. The task asks for
 * 6–8; 7 keeps every cylinder a fixed, low triangle budget (2·7 = 14 triangles)
 * while staying smooth enough for a credible silhouette. Constant so the per-LOD
 * triangle count is a clean multiple of the segment count (testable partition).
 */
const RADIAL_SEGMENTS = 7;

/** Map a node's branch order to its LOD level (non-overlapping partition). */
function lodForOrder(branchOrder: number): LodLevel {
  if (branchOrder === 0) return 0;
  if (branchOrder <= 2) return 1;
  return 2;
}

/**
 * Build the three LOD meshes for the tree. Requires {@link assignPipeModelRadii}
 * to have run (reads `radiusM`). Pure and deterministic: same skeleton + seed ⇒
 * byte-identical buffers.
 *
 * @param tree The skeleton with pipe-model radii assigned.
 * @param rng  Seeded generator; used only for leaf orientation jitter.
 */
export function buildTreeMesh(tree: MtgTree, rng: Rng): TreeMesh {
  const skeleton = collectSkeletonNodes(tree);
  const byId = new Map<number, SkeletonNode>();
  for (const n of skeleton) byId.set(n.id, n);

  const builders: Record<LodLevel, MeshBuilder> = {
    0: new MeshBuilder(),
    1: new MeshBuilder(),
    2: new MeshBuilder(),
  };

  // ── 1. Cylinders for every internode segment ────────────────────────────────
  // A segment is a parent→child pair; it is assigned to the LOD of the DISTAL
  // (child) node's branch order, so the trunk (order 0) lands in LOD0, etc. We
  // iterate in insertion order for a deterministic vertex layout.
  for (const node of skeleton) {
    if (node.parentId === null) continue;
    const parent = byId.get(node.parentId);
    if (parent === undefined) continue;
    // Only mesh intra-scale segments between two skeleton internodes.
    if (parent.scale !== MtgScale.Internode) continue;

    const lod = lodForOrder(node.props.branchOrder);
    appendCylinder(
      builders[lod],
      parent.props.position,
      node.props.position,
      radiusOf(parent),
      radiusOf(node),
    );
  }

  // ── 2. Leaf quads at every leaf-bearing terminal twig (all into LOD2) ────────
  // Deterministic order (insertion order of the skeleton), each leaf drawing a
  // fixed number of Rng values, so the buffers are reproducible for a fixed seed.
  for (const node of skeleton) {
    if (node.props.isLeafBearing !== true) continue;
    const axis = leafAxis(node, byId);
    addLeafQuad(builders[2], node.props.position, axis, radiusOf(node), rng);
  }

  return {
    lods: {
      0: builders[0].build(),
      1: builders[1].build(),
      2: builders[2].build(),
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Cylinder generation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Append a generalized cylinder (frustum) from `a` (radius `ra`) to `b` (radius
 * `rb`) with {@link RADIAL_SEGMENTS} radial divisions. Two rings of vertices,
 * connected by quads (two triangles each). Side normals are the outward radial
 * directions (unit length), a standard approximation that is exact for a true
 * cylinder and a good one for the mild taper here.
 */
function appendCylinder(builder: MeshBuilder, a: Vec3, b: Vec3, ra: number, rb: number): void {
  const axisVec = sub(b, a);
  const axisLen = length(axisVec);
  if (!(axisLen > 0)) return; // skip a zero-length segment (no geometry)
  const axisDir = scale(axisVec, 1 / axisLen);

  // Build an orthonormal frame (u, w) spanning the plane perpendicular to the
  // axis. Choosing the reference axis that is least aligned with `axisDir` keeps
  // the cross product well-conditioned (never near-zero).
  const { u, w } = perpendicularFrame(axisDir);

  // Emit two rings of RADIAL_SEGMENTS vertices each (bottom at a, top at b), with
  // matching outward radial normals, then stitch them with quads.
  const bottomBase = builder.vertexCount();
  for (let s = 0; s < RADIAL_SEGMENTS; s++) {
    const angle = (2 * Math.PI * s) / RADIAL_SEGMENTS;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    // Radial direction in the cross-section plane (unit length).
    const radial = normalize(add(scale(u, cosA), scale(w, sinA)));
    builder.addVertex(add(a, scale(radial, ra)), radial);
  }
  const topBase = builder.vertexCount();
  for (let s = 0; s < RADIAL_SEGMENTS; s++) {
    const angle = (2 * Math.PI * s) / RADIAL_SEGMENTS;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const radial = normalize(add(scale(u, cosA), scale(w, sinA)));
    builder.addVertex(add(b, scale(radial, rb)), radial);
  }

  // Stitch: for each radial slice, two triangles forming the side quad. Winding
  // is chosen so the geometric (CCW, glTF) front face points OUTWARD, matching
  // the outward radial shading normals — identical orientation convention to the
  // leaf quads in leaves.ts, so a single backface-culling setting renders the
  // whole mesh right-side-out. (A CCW front-face normal of (b0,t1,t0) is
  // +radial; verified by the winding-consistency test below.)
  for (let s = 0; s < RADIAL_SEGMENTS; s++) {
    const next = (s + 1) % RADIAL_SEGMENTS;
    const b0 = bottomBase + s;
    const b1 = bottomBase + next;
    const t0 = topBase + s;
    const t1 = topBase + next;
    // Triangle 1: b0, t1, t0 ; Triangle 2: b0, b1, t1 (CCW front face = outward).
    builder.addTriangle(b0, t1, t0);
    builder.addTriangle(b0, b1, t1);
  }
}

/**
 * An orthonormal pair (u, w) spanning the plane perpendicular to a unit axis.
 * Picks the world reference axis least aligned with `axisDir` so the first cross
 * product is well-conditioned, guaranteeing |u|,|w| ≈ 1 and u ⟂ w ⟂ axis.
 */
function perpendicularFrame(axisDir: Vec3): { u: Vec3; w: Vec3 } {
  const ax = Math.abs(axisDir.x);
  const ay = Math.abs(axisDir.y);
  const az = Math.abs(axisDir.z);
  // Reference = the world basis vector most orthogonal to the axis (smallest |·|).
  let reference: Vec3;
  if (ax <= ay && ax <= az) {
    reference = vec3(1, 0, 0);
  } else if (ay <= ax && ay <= az) {
    reference = vec3(0, 1, 0);
  } else {
    reference = vec3(0, 0, 1);
  }
  const u = normalize(cross(axisDir, reference));
  const w = normalize(cross(axisDir, u));
  return { u, w };
}

/** Radius of a node, defaulting to the min twig radius if unset (defensive). */
function radiusOf(node: SkeletonNode): number {
  const r = node.props.radiusM;
  return r !== undefined && r > 0 ? r : 0.002;
}

/**
 * The growth direction of a terminal twig (parent → node), used to orient its
 * leaf. Falls back to +Y when the parent is missing or coincident.
 */
function leafAxis(node: SkeletonNode, byId: Map<number, SkeletonNode>): Vec3 {
  if (node.parentId !== null) {
    const parent = byId.get(node.parentId);
    if (parent !== undefined) {
      const dir = sub(node.props.position, parent.props.position);
      if (length(dir) > 0) return normalize(dir);
    }
  }
  return vec3(0, 1, 0);
}
