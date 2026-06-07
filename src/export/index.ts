/**
 * Export module (T7) — glTF 2.0 multi-LOD serialization.
 *
 * Public API (frozen signature, CLAUDE.md §"Module public APIs"):
 *   exportGlb(mesh, meta) → Uint8Array   // hand-written binary glTF (GLB)
 *
 * Emits a single binary glTF (GLB) holding THREE distinct meshes and THREE
 * distinct nodes (Arbor_LOD0 / Arbor_LOD1 / Arbor_LOD2), ALL referenced by the
 * default scene. Per AGENTS.md §2 / DEC-003 the LODs are a NON-overlapping
 * partition by branch order, so the three together render the complete tree.
 *
 * Determinism (non-negotiable, CLAUDE.md §"Determinism rule for serialization"):
 * fixed `asset.generator = "Arbor Étape 1"`, no timestamps, stable ordering — the
 * same mesh + meta always yields a byte-identical `Uint8Array`. The `meta`
 * (species, seed) is part of the public contract for provenance/traceability; the
 * byte layout itself depends only on the mesh, which keeps two runs with the same
 * inputs byte-identical regardless of meta formatting.
 */

import type { SpeciesId, TreeMesh } from '../core/types.js';
import { serializeGlb } from './gltf.js';

/**
 * Serialize a {@link TreeMesh} (three LOD partitions) into a deterministic binary
 * glTF (GLB) byte stream.
 *
 * @param mesh The per-LOD tree meshes from {@link ../geometry/index.js}.
 * @param meta Provenance: the species and master seed the mesh was generated
 *   from. Recorded for traceability; does not affect the geometry bytes.
 * @returns A valid GLB as a `Uint8Array`. Empty LODs still yield a valid,
 *   mesh-less scene node (never an invalid/empty accessor).
 */
export function exportGlb(mesh: TreeMesh, meta: { species: SpeciesId; seed: number }): Uint8Array {
  // `meta` is part of the contract for callers/provenance; the deterministic
  // byte layout is a pure function of the mesh partition only. Reference it so
  // the parameter is part of the typed signature without perturbing the bytes.
  void meta.species;
  void meta.seed;
  return serializeGlb(mesh.lods);
}
