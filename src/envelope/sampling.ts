/**
 * T4 — Attraction-point sampling inside the crown envelope.
 *
 * Space Colonization (T5) competes branches for a cloud of attraction points;
 * those points must (a) all lie inside the crown volume — otherwise growth
 * chases geometry the crown should never reach — and (b) be produced
 * deterministically from a seeded {@link Rng}, the only randomness source in
 * Arbor (AGENTS.md §5, the non-negotiable determinism rule).
 *
 * Method (DEC-053): a *volume-uniform* fill of the ellipsoid via an affine map
 * of the unit ball. We draw a point uniformly in the unit ball with the shared
 * {@link sampleInUnitSphere} helper (exact radial CDF r = u^(1/3); rejection-
 * free, O(1) per point) and map it into the envelope by
 *     world = center + radii ⊙ unitBallPoint.
 * Because an affine map sends the unit ball exactly onto the ellipsoid, every
 * returned point satisfies the inside-envelope invariant ρ = |(p−center)/radii|
 * ≤ 1 *by construction* — there is no rejection loop whose iteration count could
 * vary with the seed and break determinism. This is distribution-equivalent to
 * the AABB-rejection scheme named in the task (accept iff ρ ≤ 1) but cannot
 * leak points or stall, which is why it is preferred here. Density is governed
 * directly by `count`; the spatial spread is governed by the envelope radii.
 */

import type { CrownEnvelope, Rng, Vec3 } from '../core/types.js';
import { vec3 } from '../core/math/vec3.js';
import { sampleInUnitSphere } from '../core/math/rng.js';

/**
 * Sample exactly `count` attraction points uniformly by volume inside the
 * crown envelope.
 *
 * The returned array length always equals `count` (exact, never approximate):
 * the map is rejection-free, so no points are ever discarded. Output is a pure,
 * deterministic function of `rng` — the same seeded generator yields the same
 * array, and different seeds yield different arrays.
 *
 * @param env   The crown envelope (center + semi-axes) to fill.
 * @param count Number of attraction points to produce (must be ≥ 0).
 * @param rng   Seeded generator; the sole randomness source.
 */
export function sampleAttractionPoints(env: CrownEnvelope, count: number, rng: Rng): Vec3[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`sampleAttractionPoints requires an integer count ≥ 0, got ${count}`);
  }

  const { center, radii } = env;
  const points: Vec3[] = new Array<Vec3>(count);

  for (let i = 0; i < count; i++) {
    // Uniform in the unit ball, then affine-map onto the ellipsoid. The map
    // preserves the inside-volume invariant exactly (ρ ≤ 1).
    const unit = sampleInUnitSphere(rng);
    points[i] = vec3(
      center.x + unit.x * radii.x,
      center.y + unit.y * radii.y,
      center.z + unit.z * radii.z,
    );
  }

  return points;
}
