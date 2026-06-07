/**
 * Deterministic, seeded RNG — the ONLY source of randomness in Arbor.
 *
 * Implements the frozen {@link Rng} contract with the Mulberry32 algorithm
 * (Tommy Ettinger), a fast 32-bit generator with good statistical properties
 * for procedural generation. Every stochastic stage of the pipeline takes an
 * Rng so that "same seed + same params ⇒ identical output" holds end to end
 * (AGENTS.md §5, the non-negotiable determinism rule).
 */

import type { Rng, Vec3 } from '../types.js';
import { vec3 } from './vec3.js';

/** Force a value into an unsigned 32-bit integer. */
function toUint32(n: number): number {
  return n >>> 0;
}

/**
 * One Mulberry32 step: advance `state` and return a uniform float in [0, 1).
 * The state is threaded by reference through the closure that owns it.
 */
function mulberry32Step(state: number): { state: number; value: number } {
  const s = toUint32(state + 0x6d2b79f5);
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { state: s, value };
}

/**
 * Derive an independent sub-stream seed from a parent state and a fork index.
 * Mixing in the fork index guarantees that two consecutive forks of the same
 * parent state (no `next()` between them) yield decorrelated sub-streams,
 * while leaving the parent's own `next()` sequence untouched.
 *
 * Uses a separate avalanche (a 32-bit integer hash) so the derived seed does
 * not correlate with the next value the parent would itself produce.
 */
function deriveForkSeed(state: number, forkIndex: number): number {
  let h = toUint32(state ^ Math.imul(forkIndex + 1, 0x9e3779b1));
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return toUint32(h);
}

/**
 * Create a Mulberry32 Rng from a 32-bit integer seed. Two generators built
 * from the same seed produce byte-identical sequences.
 */
export function mulberry32(seed: number): Rng {
  // `state` advances on every next(); `forkCounter` advances only on fork(),
  // so forking never perturbs the next() sequence (stable determinism).
  let state = toUint32(seed);
  let forkCounter = 0;

  const rng: Rng = {
    next(): number {
      const stepped = mulberry32Step(state);
      state = stepped.state;
      return stepped.value;
    },

    range(min: number, max: number): number {
      return min + rng.next() * (max - min);
    },

    int(maxExclusive: number): number {
      if (maxExclusive <= 0) {
        throw new RangeError(`int(maxExclusive) requires maxExclusive > 0, got ${maxExclusive}`);
      }
      return Math.floor(rng.next() * maxExclusive);
    },

    fork(): Rng {
      const childSeed = deriveForkSeed(state, forkCounter);
      forkCounter += 1;
      return mulberry32(childSeed);
    },
  };

  return rng;
}

/**
 * Sample a point uniformly inside the unit BALL (not just its surface).
 *
 * Uses the exact radial CDF: for a uniform 3-D ball the radius distribution is
 * r = u^(1/3) (since volume ∝ r³), combined with a uniformly random direction
 * drawn from a Gaussian-normalised vector. This is rejection-free, always
 * terminates in O(1), and yields a genuinely volume-uniform fill — every
 * returned point satisfies |p| ≤ 1.
 */
export function sampleInUnitSphere(rng: Rng): Vec3 {
  // Uniform direction on the sphere via 3 standard normals (Box–Muller), then
  // normalise. A zero draw is astronomically unlikely but guarded for safety.
  let dx = 0;
  let dy = 0;
  let dz = 0;
  let normSq = 0;
  // Loop only re-runs in the degenerate all-zero case (probability ~0).
  do {
    dx = standardNormal(rng);
    dy = standardNormal(rng);
    dz = standardNormal(rng);
    normSq = dx * dx + dy * dy + dz * dz;
  } while (normSq === 0);

  const invNorm = 1 / Math.sqrt(normSq);
  // Radial CDF inverse: r = u^(1/3) gives volume-uniform radii in [0,1].
  const radius = Math.cbrt(rng.next());
  const k = radius * invNorm;
  return vec3(dx * k, dy * k, dz * k);
}

/**
 * One standard normal draw via the Box–Muller transform. Two uniforms in,
 * one normal out (the paired value is discarded to keep the stream simple and
 * the draw count per call constant for determinism).
 */
function standardNormal(rng: Rng): number {
  // Avoid log(0): u1 is drawn in (0,1] by mapping the [0,1) uniform.
  const u1 = 1 - rng.next();
  const u2 = rng.next();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
