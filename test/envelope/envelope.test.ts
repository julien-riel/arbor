/**
 * T4 — Crown envelope + attraction-point sampling.
 *
 * Tests written FIRST (TDD). They encode the AGENTS.md §3 "Done quand" criteria
 * for T4 AND the scientific invariants that the envelope/sampler must satisfy:
 *
 *  - the envelope geometry is derived purely from TargetDimensions
 *    (center on the trunk + half the crown height; horizontal radii = crown
 *    radius; vertical half-extent = crownHeight/2);
 *  - EVERY sampled attraction point lies inside the envelope volume (the
 *    growth stage must never chase a point outside the crown);
 *  - the requested count is honoured;
 *  - DETERMINISM: same seed ⇒ identical array; different seed ⇒ different;
 *  - density/shape is controllable (count drives density; species can broaden
 *    the spheroid).
 *
 * Each invariant-guarding assertion is written so that it would FAIL if the
 * invariant were violated (e.g. a point leaking outside the ellipsoid).
 */

import { describe, it, expect } from 'vitest';
import type { CrownEnvelope, TargetDimensions, Vec3 } from '../../src/core/types.js';
import { buildEnvelope, sampleAttractionPoints } from '../../src/envelope/index.js';
import { mulberry32 } from '../../src/core/math/rng.js';

/** A representative mature Acer saccharum-ish target (units: m, except dbhCm). */
const SUGAR_MAPLE: TargetDimensions = {
  heightM: 22,
  dbhCm: 55,
  crownRadiusM: 7,
  trunkHeightM: 6,
};

/** Normalised radial coordinate ρ = |(p - center) / radii|. ρ ≤ 1 ⇔ inside. */
function normalizedRadius(p: Vec3, env: CrownEnvelope): number {
  const nx = (p.x - env.center.x) / env.radii.x;
  const ny = (p.y - env.center.y) / env.radii.y;
  const nz = (p.z - env.center.z) / env.radii.z;
  return Math.sqrt(nx * nx + ny * ny + nz * nz);
}

describe('buildEnvelope — geometry derived from TargetDimensions', () => {
  it('places the ellipsoid center on the trunk axis at trunkHeight + crownHeight/2', () => {
    const env = buildEnvelope(SUGAR_MAPLE, 'acer_saccharum');
    const crownHeight = SUGAR_MAPLE.heightM - SUGAR_MAPLE.trunkHeightM; // 16
    expect(env.center.x).toBe(0);
    expect(env.center.z).toBe(0);
    expect(env.center.y).toBeCloseTo(SUGAR_MAPLE.trunkHeightM + crownHeight / 2, 12); // 14
  });

  it('sets horizontal radii to the crown radius and vertical half-extent to crownHeight/2', () => {
    const env = buildEnvelope(SUGAR_MAPLE, 'acer_saccharum');
    const crownHeight = SUGAR_MAPLE.heightM - SUGAR_MAPLE.trunkHeightM; // 16
    expect(env.radii.x).toBeCloseTo(SUGAR_MAPLE.crownRadiusM, 12);
    expect(env.radii.z).toBeCloseTo(SUGAR_MAPLE.crownRadiusM, 12);
    expect(env.radii.y).toBeCloseTo(crownHeight / 2, 12); // 8
  });

  it('encloses the crown exactly: top of envelope = tree height, bottom = trunk height', () => {
    const env = buildEnvelope(SUGAR_MAPLE, 'acer_saccharum');
    const top = env.center.y + env.radii.y;
    const bottom = env.center.y - env.radii.y;
    expect(top).toBeCloseTo(SUGAR_MAPLE.heightM, 12); // 22
    expect(bottom).toBeCloseTo(SUGAR_MAPLE.trunkHeightM, 12); // 6
  });

  it('is a pure function of its inputs (same inputs ⇒ structurally equal envelope)', () => {
    const a = buildEnvelope(SUGAR_MAPLE, 'acer_saccharum');
    const b = buildEnvelope(SUGAR_MAPLE, 'acer_saccharum');
    expect(b).toEqual(a);
  });

  it('broadens the crown for silver maple (spheroid, wider than the sugar-maple ellipsoid)', () => {
    // Silver maple (Acer saccharinum) has a notably broad, spreading crown:
    // we allow a species-driven horizontal broadening (logged as a DEC). The
    // broadening must stay DRIVEN BY the target crown radius, not hand-tuned.
    const sugar = buildEnvelope(SUGAR_MAPLE, 'acer_saccharum');
    const silver = buildEnvelope(SUGAR_MAPLE, 'acer_saccharinum');
    expect(silver.shape).toBe('spheroid');
    expect(sugar.shape).toBe('ellipsoid');
    // broader horizontally for the same target crown radius
    expect(silver.radii.x).toBeGreaterThan(sugar.radii.x);
    expect(silver.radii.z).toBeGreaterThan(sugar.radii.z);
    // still proportional to the supplied crown radius (driven by dimensions)
    expect(silver.radii.x / SUGAR_MAPLE.crownRadiusM).toBeCloseTo(
      silver.radii.z / SUGAR_MAPLE.crownRadiusM,
      12,
    );
    // vertical extent unchanged (still anchored to crown height)
    expect(silver.radii.y).toBeCloseTo(sugar.radii.y, 12);
    expect(silver.center).toEqual(sugar.center);
  });
});

describe('sampleAttractionPoints — count + inside-envelope invariants', () => {
  const env = buildEnvelope(SUGAR_MAPLE, 'acer_saccharum');

  it('returns exactly the requested number of points', () => {
    for (const count of [0, 1, 10, 250, 1000]) {
      const pts = sampleAttractionPoints(env, count, mulberry32(7));
      expect(pts.length).toBe(count);
    }
  });

  it('places EVERY sampled point strictly inside the ellipsoid (ρ ≤ 1)', () => {
    const pts = sampleAttractionPoints(env, 5000, mulberry32(99));
    let maxRho = 0;
    for (const p of pts) {
      const rho = normalizedRadius(p, env);
      maxRho = Math.max(maxRho, rho);
    }
    // Invariant: no point may leak outside the crown volume. A buggy sampler
    // (e.g. sampling the AABB without rejection) would push maxRho up toward √3.
    expect(maxRho).toBeLessThanOrEqual(1 + 1e-9);
  });

  it('FAILS-LOUD guard: a non-trivial fraction of points is well inside (not all on the shell)', () => {
    // Guards against a degenerate "surface-only" sampler masquerading as a
    // volume fill: a volume-uniform fill puts most points off the shell.
    const pts = sampleAttractionPoints(env, 2000, mulberry32(123));
    const interior = pts.filter((p) => normalizedRadius(p, env) < 0.9).length;
    expect(interior).toBeGreaterThan(pts.length * 0.4);
  });

  it('fills the whole crown: points appear in every octant of the envelope', () => {
    // A correct volume fill is not biased to one side; every octant relative to
    // the center should receive at least one point for a large sample.
    const pts = sampleAttractionPoints(env, 4000, mulberry32(2024));
    const octants = new Set<string>();
    for (const p of pts) {
      const sx = p.x >= env.center.x ? '+' : '-';
      const sy = p.y >= env.center.y ? '+' : '-';
      const sz = p.z >= env.center.z ? '+' : '-';
      octants.add(`${sx}${sy}${sz}`);
    }
    expect(octants.size).toBe(8);
  });

  it('honours envelope scale: a smaller crown radius yields a tighter horizontal spread', () => {
    const small: TargetDimensions = { ...SUGAR_MAPLE, crownRadiusM: 2 };
    const big: TargetDimensions = { ...SUGAR_MAPLE, crownRadiusM: 10 };
    const smallEnv = buildEnvelope(small, 'acer_saccharum');
    const bigEnv = buildEnvelope(big, 'acer_saccharum');
    const spread = (env_: CrownEnvelope): number => {
      const pts = sampleAttractionPoints(env_, 2000, mulberry32(55));
      return Math.max(...pts.map((p) => Math.abs(p.x - env_.center.x)));
    };
    expect(spread(smallEnv)).toBeLessThan(spread(bigEnv));
    // and never exceeds the horizontal semi-axis
    expect(spread(smallEnv)).toBeLessThanOrEqual(smallEnv.radii.x + 1e-9);
    expect(spread(bigEnv)).toBeLessThanOrEqual(bigEnv.radii.x + 1e-9);
  });
});

describe('sampleAttractionPoints — determinism (the non-negotiable rule)', () => {
  const env = buildEnvelope(SUGAR_MAPLE, 'acer_saccharum');

  it('same seed ⇒ byte-identical array', () => {
    const a = sampleAttractionPoints(env, 500, mulberry32(42));
    const b = sampleAttractionPoints(env, 500, mulberry32(42));
    expect(b).toEqual(a);
    // explicit element-wise equality (catches any NaN / ordering drift)
    for (let i = 0; i < a.length; i++) {
      expect(b[i]!.x).toBe(a[i]!.x);
      expect(b[i]!.y).toBe(a[i]!.y);
      expect(b[i]!.z).toBe(a[i]!.z);
    }
  });

  it('different seed ⇒ different array (sampler actually consumes the Rng)', () => {
    const a = sampleAttractionPoints(env, 500, mulberry32(1));
    const b = sampleAttractionPoints(env, 500, mulberry32(2));
    expect(b).not.toEqual(a);
  });

  it('does not depend on wall-clock or hidden global state across calls', () => {
    // Two fresh generators with the same seed, interleaved with an unrelated
    // call in between, must still match — proving no shared mutable state.
    const first = sampleAttractionPoints(env, 300, mulberry32(7));
    sampleAttractionPoints(env, 17, mulberry32(999)); // unrelated draw
    const second = sampleAttractionPoints(env, 300, mulberry32(7));
    expect(second).toEqual(first);
  });
});

describe('sampleAttractionPoints — density is controllable', () => {
  const env = buildEnvelope(SUGAR_MAPLE, 'acer_saccharum');

  it('doubling the count roughly doubles the point density (count drives density)', () => {
    const sparse = sampleAttractionPoints(env, 500, mulberry32(8));
    const dense = sampleAttractionPoints(env, 1000, mulberry32(8));
    expect(dense.length).toBe(2 * sparse.length);
  });
});
