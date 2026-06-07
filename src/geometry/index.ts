/**
 * Geometry module (T6) — pipe model (Shinozaki), taper, leaf quads, meshing.
 *
 * Public API (frozen signatures, CLAUDE.md §"Module public APIs"):
 *   assignPipeModelRadii(tree, targetDbhCm) → void   // mutates radiusM (DEC-020)
 *   measureGeneratedDbhCm(tree)             → number // diameter (cm) at 1.3 m
 *   buildTreeMesh(tree, rng)                → TreeMesh// cylinders + leaf quads, per-LOD
 *
 * Closes the loop between the allometric DBH target (T3) and the grown skeleton
 * (T5): the pipe model sizes each internode so the trunk diameter at breast
 * height matches the target, and the mesher turns the sized skeleton into three
 * non-overlapping LOD meshes (AGENTS.md §2) ready for glTF export (T7).
 */

export { assignPipeModelRadii, measureGeneratedDbhCm } from './pipe-model.js';
export { buildTreeMesh } from './mesh.js';
