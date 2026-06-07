/**
 * T6 — Incremental triangle-mesh builder.
 *
 * Accumulates vertices (position + normal) and triangle indices, then packs them
 * into the glTF-ready {@link MeshData} layout (flat Float32 xyz triples for
 * positions and normals, Uint32 triangle indices). Keeps the per-LOD meshing in
 * {@link buildTreeMesh} concise and guarantees the structural invariant
 * positions.length === normals.length === 3·vertexCount, indices.length ===
 * 3·triangleCount.
 *
 * No randomness, no clock: the buffers are a pure function of the calls made, so
 * the same sequence of additions yields byte-identical output.
 */

import type { MeshData, Vec3 } from '../core/types.js';

export class MeshBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly indices: number[] = [];
  private count = 0;

  /** Current vertex count (the index the next added vertex will receive). */
  vertexCount(): number {
    return this.count;
  }

  /**
   * Add a vertex with its (already unit-length) normal; returns its index. The
   * normal is normalised defensively so the output always satisfies the
   * unit-length mesh invariant even if the caller passes a non-unit vector.
   */
  addVertex(position: Vec3, normal: Vec3): number {
    const len = Math.sqrt(normal.x * normal.x + normal.y * normal.y + normal.z * normal.z);
    // A zero normal would break the unit-length invariant; substitute +Y. This
    // is purely defensive — callers pass unit radial / face normals.
    const inv = len > 0 ? 1 / len : 0;
    const nx = len > 0 ? normal.x * inv : 0;
    const ny = len > 0 ? normal.y * inv : 1;
    const nz = len > 0 ? normal.z * inv : 0;

    this.positions.push(position.x, position.y, position.z);
    this.normals.push(nx, ny, nz);
    const index = this.count;
    this.count += 1;
    return index;
  }

  /**
   * Add a triangle by vertex indices. The three indices must be distinct (a
   * repeated index is a degenerate triangle) — this is the caller's contract;
   * the mesher only ever emits distinct, non-collinear vertices.
   */
  addTriangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  /** Pack the accumulated geometry into a {@link MeshData}. */
  build(): MeshData {
    return {
      positions: Float32Array.from(this.positions),
      normals: Float32Array.from(this.normals),
      indices: Uint32Array.from(this.indices),
    };
  }
}
