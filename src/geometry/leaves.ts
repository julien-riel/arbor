/**
 * T6 — Leaf quads.
 *
 * Each leaf-bearing terminal twig gets ONE simple planar quad (two triangles).
 * Per AGENTS.md §0, leaves are deliberately simple placeholders — the esthetic
 * pass (realistic foliage atlases, etc.) is out of scope for Étape 1; here only
 * mesh VALIDITY matters. The quad is sized relative to the twig radius, oriented
 * along the twig's growth axis, and given a small SEEDED orientation jitter (a
 * roll about the axis plus a slight tilt), which is the only randomness in the
 * mesher and the reason the leaf buffers differ between seeds while remaining
 * deterministic for a fixed seed.
 */

import type { Rng, Vec3 } from '../core/types.js';
import { add, cross, length, normalize, scale, sub, vec3 } from '../core/math/vec3.js';
import type { MeshBuilder } from './mesh-builder.js';

/** Leaf blade length as a multiple of the twig radius (clamped to a min size). */
const LEAF_LENGTH_FACTOR = 6;
/** Leaf blade width as a multiple of its length (a leaf is longer than wide). */
const LEAF_WIDTH_FACTOR = 0.6;
/** Absolute minimum blade length (m) so tiny twigs still get a visible leaf. */
const MIN_LEAF_LENGTH_M = 0.04;
/** Maximum tilt of the blade away from the twig axis, radians (seeded jitter). */
const MAX_TILT_RAD = 0.5;

/**
 * Append a single leaf quad at `attach`, extending along `axis` (the twig growth
 * direction), with a seeded roll + tilt. Emits four vertices and two triangles
 * into `builder`; both triangles are non-degenerate (the blade has strictly
 * positive length and width). Consumes a FIXED number of Rng draws (2) so the
 * buffer layout is reproducible for a fixed seed.
 *
 * @param builder Target mesh builder (the leaf is added to LOD2 by the caller).
 * @param attach  World-space attachment point (the terminal twig position).
 * @param axis    Unit growth direction of the twig (blade extends along it).
 * @param twigRadius Radius of the twig, used to scale the blade.
 * @param rng     Seeded generator (roll + tilt jitter; exactly 2 draws).
 */
export function addLeafQuad(
  builder: MeshBuilder,
  attach: Vec3,
  axis: Vec3,
  twigRadius: number,
  rng: Rng,
): void {
  const bladeLength = Math.max(twigRadius * LEAF_LENGTH_FACTOR, MIN_LEAF_LENGTH_M);
  const bladeWidth = bladeLength * LEAF_WIDTH_FACTOR;

  // Frame around the axis: (side, up) span the plane perpendicular to `axis`.
  const { side, up } = perpendicularFrame(axis);

  // Seeded jitter: roll about the axis, and a tilt of the blade direction away
  // from the pure axis toward `side`. Exactly two Rng draws (constant count).
  const roll = rng.range(0, 2 * Math.PI);
  const tilt = rng.range(-MAX_TILT_RAD, MAX_TILT_RAD);

  // Rolled in-plane basis (width direction) and the blade direction tilted off
  // the axis by `tilt` within the (axis, rolledWidth) plane.
  const rolledWidth = normalize(add(scale(side, Math.cos(roll)), scale(up, Math.sin(roll))));
  const bladeDir = normalize(add(scale(axis, Math.cos(tilt)), scale(rolledWidth, Math.sin(tilt))));

  // Quad corners: a rectangle starting at the attach point, extending `bladeDir`
  // by bladeLength and spanning ±half width along `rolledWidth`.
  const halfWidth = bladeWidth / 2;
  const tip = add(attach, scale(bladeDir, bladeLength));
  const widthOffset = scale(rolledWidth, halfWidth);

  const p0 = sub(attach, widthOffset); // base-left
  const p1 = add(attach, widthOffset); // base-right
  const p2 = add(tip, widthOffset); // tip-right
  const p3 = sub(tip, widthOffset); // tip-left

  // Quad face normal (unit length): perpendicular to the blade plane.
  let normal = cross(sub(p1, p0), sub(p3, p0));
  normal = length(normal) > 0 ? normalize(normal) : axis;

  const i0 = builder.addVertex(p0, normal);
  const i1 = builder.addVertex(p1, normal);
  const i2 = builder.addVertex(p2, normal);
  const i3 = builder.addVertex(p3, normal);

  // Two triangles: (p0, p1, p2) and (p0, p2, p3) — both non-degenerate.
  builder.addTriangle(i0, i1, i2);
  builder.addTriangle(i0, i2, i3);
}

/**
 * An orthonormal pair (side, up) spanning the plane perpendicular to a unit
 * axis. Picks the world reference axis least aligned with `axis` so the cross
 * product is well-conditioned (unit, mutually perpendicular vectors).
 */
function perpendicularFrame(axis: Vec3): { side: Vec3; up: Vec3 } {
  const ax = Math.abs(axis.x);
  const ay = Math.abs(axis.y);
  const az = Math.abs(axis.z);
  let reference: Vec3;
  if (ax <= ay && ax <= az) {
    reference = vec3(1, 0, 0);
  } else if (ay <= ax && ay <= az) {
    reference = vec3(0, 1, 0);
  } else {
    reference = vec3(0, 0, 1);
  }
  const side = normalize(cross(axis, reference));
  const up = normalize(cross(axis, side));
  return { side, up };
}
