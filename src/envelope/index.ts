/**
 * Crown-envelope module (T4): build the parametric crown volume from the
 * allometric target dimensions, and sample deterministic attraction points
 * inside it for Space Colonization (T5).
 *
 * Public API (frozen signatures, CLAUDE.md §"Module public APIs"):
 *   buildEnvelope(dim, species)            → CrownEnvelope
 *   sampleAttractionPoints(env, count, rng) → Vec3[]
 */

export { buildEnvelope } from './envelope.js';
export { sampleAttractionPoints } from './sampling.js';
