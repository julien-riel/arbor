/**
 * Pure Vec3 helpers over the frozen immutable {@link Vec3} ({x,y,z}, Y up).
 *
 * Every function is pure: it never mutates its inputs and returns a fresh,
 * frozen vector. This keeps the generation pipeline referentially transparent
 * and safe to share across deterministic stages (AGENTS.md §5).
 */

import type { Vec3 } from '../types.js';

/** Construct an immutable Vec3. */
export function vec3(x: number, y: number, z: number): Vec3 {
  return Object.freeze({ x, y, z });
}

/** Componentwise sum a + b. */
export function add(a: Vec3, b: Vec3): Vec3 {
  return vec3(a.x + b.x, a.y + b.y, a.z + b.z);
}

/** Componentwise difference a - b. */
export function sub(a: Vec3, b: Vec3): Vec3 {
  return vec3(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Scalar multiple s · v. */
export function scale(v: Vec3, s: number): Vec3 {
  return vec3(v.x * s, v.y * s, v.z * s);
}

/** Euclidean dot product a · b. */
export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/**
 * Right-handed cross product a × b. Orthogonal to both operands; obeys the
 * Y-up basis identity x × y = z used throughout Arbor's coordinate convention.
 */
export function cross(a: Vec3, b: Vec3): Vec3 {
  return vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
}

/** Euclidean length |v|. */
export function length(v: Vec3): number {
  return Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
}

/** Squared Euclidean length |v|² (avoids the sqrt when only comparing). */
export function lengthSq(v: Vec3): number {
  return v.x * v.x + v.y * v.y + v.z * v.z;
}

/**
 * Unit vector in the direction of v. The zero vector maps to the zero vector
 * (no NaN), so callers never have to special-case degenerate input.
 */
export function normalize(v: Vec3): Vec3 {
  const len = length(v);
  if (len === 0) return vec3(0, 0, 0);
  const inv = 1 / len;
  return vec3(v.x * inv, v.y * inv, v.z * inv);
}

/** Euclidean distance |a - b|. */
export function distance(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Linear interpolation a + t·(b - a). Hits the endpoints exactly: t = 0 → a,
 * t = 1 → b (no floating-point drift at the bounds).
 */
export function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  if (t === 0) return vec3(a.x, a.y, a.z);
  if (t === 1) return vec3(b.x, b.y, b.z);
  return vec3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
}
