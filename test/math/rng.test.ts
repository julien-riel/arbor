import { describe, it, expect } from 'vitest';
import { mulberry32, sampleInUnitSphere } from '../../src/core/math/rng.js';
import { length } from '../../src/core/math/vec3.js';
import type { Rng } from '../../src/core/types.js';

/**
 * T1 "Done quand" = DETERMINISM. Every assertion below is a determinism /
 * correctness invariant: same seed ⇒ identical sequence, fork() reproducible
 * yet decorrelated, sampleInUnitSphere always inside the unit ball, and a
 * uniformity sanity check on next().
 */

const SEED = 0xc0ffee;

function take(rng: Rng, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) out.push(rng.next());
  return out;
}

describe('mulberry32 determinism', () => {
  it('two generators with the SAME seed produce identical sequences', () => {
    const a = take(mulberry32(SEED), 256);
    const b = take(mulberry32(SEED), 256);
    expect(a).toEqual(b);
  });

  it('different seeds produce different sequences', () => {
    const a = take(mulberry32(SEED), 64);
    const b = take(mulberry32(SEED + 1), 64);
    expect(a).not.toEqual(b);
  });

  it('next() always lies in [0, 1)', () => {
    const rng = mulberry32(SEED);
    for (let i = 0; i < 100_000; i += 1) {
      const v = rng.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('mulberry32 range / int helpers', () => {
  it('range(min,max) stays within [min, max) and is deterministic', () => {
    const a = mulberry32(SEED);
    const b = mulberry32(SEED);
    for (let i = 0; i < 10_000; i += 1) {
      const va = a.range(-3, 7);
      const vb = b.range(-3, 7);
      expect(va).toBe(vb); // determinism
      expect(va).toBeGreaterThanOrEqual(-3);
      expect(va).toBeLessThan(7);
    }
  });

  it('int(maxExclusive) returns integers in [0, maxExclusive)', () => {
    const rng = mulberry32(SEED);
    const max = 13;
    const seen = new Set<number>();
    for (let i = 0; i < 20_000; i += 1) {
      const v = rng.int(max);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(max);
      seen.add(v);
    }
    // Sanity: every bucket should be hit over 20k draws.
    expect(seen.size).toBe(max);
  });

  it('int(1) is always 0 (degenerate range)', () => {
    const rng = mulberry32(SEED);
    for (let i = 0; i < 100; i += 1) expect(rng.int(1)).toBe(0);
  });
});

describe('mulberry32 fork()', () => {
  it('fork() is deterministic: same seed ⇒ same forked sub-stream', () => {
    const childOf = (): number[] => {
      const parent = mulberry32(SEED);
      parent.next(); // advance the parent a few steps
      parent.next();
      return take(parent.fork(), 128);
    };
    expect(childOf()).toEqual(childOf());
  });

  it('a forked stream differs from the parent stream (decorrelated)', () => {
    const parent = mulberry32(SEED);
    const child = parent.fork();
    const childSeq = take(child, 128);
    const parentSeq = take(parent, 128);
    expect(childSeq).not.toEqual(parentSeq);
  });

  it('sibling forks taken from the same parent state do NOT collide', () => {
    const parent = mulberry32(SEED);
    const s1 = take(parent.fork(), 128);
    const s2 = take(parent.fork(), 128);
    // Two consecutive forks must yield independent, different sub-streams.
    expect(s1).not.toEqual(s2);
  });

  it('forking does not disturb the parent stream reproducibility', () => {
    const withFork = (): number[] => {
      const p = mulberry32(SEED);
      const head = take(p, 4);
      p.fork(); // fork in the middle
      const tail = take(p, 4);
      return [...head, ...tail];
    };
    const noFork = (): number[] => take(mulberry32(SEED), 8);
    // A fork in the middle MUST NOT consume draws from the parent stream:
    // the parent sequence is unchanged whether or not we forked.
    expect(withFork()).toEqual(noFork());
  });
});

describe('mulberry32 uniformity sanity', () => {
  it('mean of next() over N draws is approximately 0.5', () => {
    const rng = mulberry32(SEED);
    const N = 200_000;
    let sum = 0;
    for (let i = 0; i < N; i += 1) sum += rng.next();
    const mean = sum / N;
    expect(mean).toBeGreaterThan(0.49);
    expect(mean).toBeLessThan(0.51);
  });

  it('roughly even occupancy across 10 buckets', () => {
    const rng = mulberry32(SEED + 7);
    const buckets = new Array<number>(10).fill(0);
    const N = 100_000;
    for (let i = 0; i < N; i += 1) {
      const idx = Math.min(9, Math.floor(rng.next() * 10));
      buckets[idx] += 1;
    }
    const expected = N / 10;
    for (const count of buckets) {
      // Each bucket within ±10% of uniform expectation.
      expect(count).toBeGreaterThan(expected * 0.9);
      expect(count).toBeLessThan(expected * 1.1);
    }
  });
});

describe('sampleInUnitSphere', () => {
  it('is deterministic for a given Rng sequence', () => {
    const run = (): number[] => {
      const rng = mulberry32(SEED);
      const out: number[] = [];
      for (let i = 0; i < 50; i += 1) {
        const p = sampleInUnitSphere(rng);
        out.push(p.x, p.y, p.z);
      }
      return out;
    };
    expect(run()).toEqual(run());
  });

  it('EVERY sample lies inside the unit ball (invariant: length <= 1)', () => {
    const rng = mulberry32(SEED);
    for (let i = 0; i < 100_000; i += 1) {
      const p = sampleInUnitSphere(rng);
      expect(length(p)).toBeLessThanOrEqual(1 + 1e-12);
    }
  });

  it('fills the ball: samples appear in all 8 octants and reach the interior', () => {
    const rng = mulberry32(SEED);
    const octants = new Set<string>();
    let maxR = 0;
    for (let i = 0; i < 50_000; i += 1) {
      const p = sampleInUnitSphere(rng);
      octants.add(`${p.x >= 0 ? '+' : '-'}${p.y >= 0 ? '+' : '-'}${p.z >= 0 ? '+' : '-'}`);
      maxR = Math.max(maxR, length(p));
    }
    expect(octants.size).toBe(8);
    // Should get close to the surface but never exceed it.
    expect(maxR).toBeGreaterThan(0.95);
    expect(maxR).toBeLessThanOrEqual(1 + 1e-12);
  });

  it('is approximately volume-uniform: ~1/8 of samples fall in radius <= 0.5', () => {
    // For a uniform ball, P(r <= 0.5) = (0.5)^3 = 0.125.
    const rng = mulberry32(SEED + 3);
    const N = 200_000;
    let inner = 0;
    for (let i = 0; i < N; i += 1) {
      if (length(sampleInUnitSphere(rng)) <= 0.5) inner += 1;
    }
    const frac = inner / N;
    // A surface-biased sampler would give far less than 0.125 here.
    expect(frac).toBeGreaterThan(0.11);
    expect(frac).toBeLessThan(0.14);
  });
});
