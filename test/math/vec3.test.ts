import { describe, it, expect } from 'vitest';
import {
  vec3,
  add,
  sub,
  scale,
  dot,
  cross,
  length,
  normalize,
  distance,
  lerp,
} from '../../src/core/math/vec3.js';
import type { Vec3 } from '../../src/core/types.js';

/**
 * T1 vec3 identities. Each assertion guards a mathematical invariant: if the
 * implementation violates the identity (e.g. cross product not orthogonal,
 * normalize not unit length, lerp not hitting endpoints) the test fails.
 */

const EPS = 1e-12;

function expectVecClose(actual: Vec3, expected: Vec3, eps = EPS): void {
  expect(actual.x).toBeCloseTo(expected.x, 10);
  expect(actual.y).toBeCloseTo(expected.y, 10);
  expect(actual.z).toBeCloseTo(expected.z, 10);
  // Tighten beyond toBeCloseTo's 0.5e-10 default where we can.
  expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(eps + 1e-9);
  expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(eps + 1e-9);
  expect(Math.abs(actual.z - expected.z)).toBeLessThanOrEqual(eps + 1e-9);
}

describe('vec3 construction & immutability', () => {
  it('vec3() builds the frozen {x,y,z} shape', () => {
    const v = vec3(1, 2, 3);
    expect(v).toEqual({ x: 1, y: 2, z: 3 });
  });

  it('returns immutable vectors (readonly Vec3 contract)', () => {
    const v = vec3(1, 2, 3);
    expect(Object.isFrozen(v)).toBe(true);
  });

  it('operations do not mutate their inputs', () => {
    const a = vec3(1, 2, 3);
    const b = vec3(4, 5, 6);
    add(a, b);
    sub(a, b);
    scale(a, 5);
    cross(a, b);
    normalize(a);
    lerp(a, b, 0.5);
    expect(a).toEqual({ x: 1, y: 2, z: 3 });
    expect(b).toEqual({ x: 4, y: 5, z: 6 });
  });
});

describe('vec3 arithmetic', () => {
  it('add / sub are componentwise inverses', () => {
    const a = vec3(1, -2, 3.5);
    const b = vec3(-4, 0.25, 7);
    expect(add(a, b)).toEqual({ x: -3, y: -1.75, z: 10.5 });
    expectVecClose(sub(add(a, b), b), a);
  });

  it('scale multiplies every component', () => {
    expect(scale(vec3(1, 2, 3), -2)).toEqual({ x: -2, y: -4, z: -6 });
    expect(scale(vec3(1, 2, 3), 0)).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('vec3 dot / cross identities', () => {
  it('dot of orthonormal basis vectors is 0; self-dot is squared length', () => {
    const x = vec3(1, 0, 0);
    const y = vec3(0, 1, 0);
    expect(dot(x, y)).toBe(0);
    expect(dot(vec3(2, -3, 6), vec3(2, -3, 6))).toBe(4 + 9 + 36);
  });

  it('cross product is orthogonal to BOTH operands (invariant)', () => {
    const a = vec3(3, -3, 1);
    const b = vec3(4, 9, 2);
    const c = cross(a, b);
    // Orthogonality: c · a === 0 and c · b === 0 (within float tolerance).
    expect(Math.abs(dot(c, a))).toBeLessThan(1e-9);
    expect(Math.abs(dot(c, b))).toBeLessThan(1e-9);
  });

  it('cross obeys the right-hand rule for the Y-up basis (x × y = z)', () => {
    const x = vec3(1, 0, 0);
    const y = vec3(0, 1, 0);
    expectVecClose(cross(x, y), vec3(0, 0, 1));
    // Anti-commutativity: y × x = -(x × y).
    expectVecClose(cross(y, x), vec3(0, 0, -1));
  });

  it('cross of parallel vectors is the zero vector', () => {
    expectVecClose(cross(vec3(2, 4, 6), vec3(1, 2, 3)), vec3(0, 0, 0));
  });
});

describe('vec3 length / normalize / distance', () => {
  it('length matches the Euclidean norm', () => {
    expect(length(vec3(3, 4, 0))).toBeCloseTo(5, 12);
    expect(length(vec3(0, 0, 0))).toBe(0);
  });

  it('normalize yields a UNIT vector (invariant: length === 1)', () => {
    const n = normalize(vec3(0, 3, 4));
    expect(length(n)).toBeCloseTo(1, 12);
    // Direction preserved.
    expectVecClose(n, vec3(0, 0.6, 0.8));
  });

  it('normalize of the zero vector does not produce NaN', () => {
    const n = normalize(vec3(0, 0, 0));
    expect(Number.isNaN(n.x)).toBe(false);
    expect(Number.isNaN(n.y)).toBe(false);
    expect(Number.isNaN(n.z)).toBe(false);
  });

  it('distance is symmetric and equals length of the difference', () => {
    const a = vec3(1, 2, 3);
    const b = vec3(4, 6, 3);
    expect(distance(a, b)).toBeCloseTo(5, 12);
    expect(distance(a, b)).toBeCloseTo(distance(b, a), 12);
    expect(distance(a, b)).toBeCloseTo(length(sub(a, b)), 12);
  });
});

describe('vec3 lerp', () => {
  it('lerp hits both endpoints exactly (invariant: t=0 → a, t=1 → b)', () => {
    const a = vec3(1, 2, 3);
    const b = vec3(5, -4, 9);
    expect(lerp(a, b, 0)).toEqual(a);
    expect(lerp(a, b, 1)).toEqual(b);
  });

  it('lerp midpoint is the average of the endpoints', () => {
    const a = vec3(0, 0, 0);
    const b = vec3(2, 4, 8);
    expectVecClose(lerp(a, b, 0.5), vec3(1, 2, 4));
  });
});
