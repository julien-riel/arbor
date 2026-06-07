/**
 * Growth module (T5) — Space Colonization (Runions, Lane & Prusinkiewicz 2007).
 *
 * Public API (frozen signatures, CLAUDE.md §"Module public APIs"):
 *   growSkeleton(env, attractors, trunkBaseToCrown, params, rng) → MtgTree
 *
 * Grows a branch skeleton by competing for a cloud of attraction points and
 * writes it into the MTG (T2) at the Internode scale with a coherent
 * Plant → Axis → GrowthUnit → Internode decomposition, so the geometry (T6) and
 * LOD export (T7) can walk it by branch order.
 */

export { growSkeleton } from './space-colonization.js';
export type { SpaceColonizationParams } from './space-colonization.js';
