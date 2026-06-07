/**
 * Arbor — frozen public API (T8).
 *
 * The end-to-end generator: turn a `species + context + seed` into a complete
 * {@link GeneratedTree} (dimensions, crown envelope, attractor count, MTG
 * skeleton, per-LOD mesh) and, via {@link generateGlb}, into a deterministic
 * binary glTF (GLB).
 *
 * Pipeline (AGENTS.md §1, the "what" → "how" separation):
 *   1. allometry (T3)  — getTargetDimensions(species, ctx) → external dimensions
 *   2. envelope  (T4)  — buildEnvelope(dims, species) → crown volume
 *   3. attractors(T4)  — sampleAttractionPoints(env, count, rng) inside the crown
 *   4. growth    (T5)  — growSkeleton(env, attractors, trunkHeight, params, rng)
 *   5. pipe model(T6)  — assignPipeModelRadii(tree, dbhCm) → radii match DBH
 *   6. meshing   (T6)  — buildTreeMesh(tree, rng) → 3 non-overlapping LOD meshes
 *   7. export    (T7)  — exportGlb(mesh, meta) → deterministic GLB bytes
 *
 * DETERMINISM (non-negotiable, AGENTS.md §4.4): every stochastic stage owns a
 * PRIVATE Rng sub-stream via `rng.fork()`, derived once from the master seed
 * (`mulberry32(opts.seed)`). Forking (DEC-030) means adding/removing draws in one
 * stage never shifts the numbers another stage sees, and the stage order is
 * fixed, so the same `opts` always yields byte-identical output.
 *
 * Re-exports the entire frozen type contract so a consumer needs only this entry
 * point: `import { generateGlb, type SpeciesId } from "arbor"`.
 */

import { mulberry32 } from './core/math/index.js';
import { getTargetDimensions } from './allometry/index.js';
import { buildEnvelope, sampleAttractionPoints } from './envelope/index.js';
import { growSkeleton } from './growth/index.js';
import type { SpaceColonizationParams } from './growth/index.js';
import { assignPipeModelRadii, buildTreeMesh } from './geometry/index.js';
import { exportGlb } from './export/index.js';
import type { CrownEnvelope, GenerateOptions, GeneratedTree } from './core/types.js';

export * from './core/types.js';
// Re-export the geometry measurement helper so callers (and the integration
// tests) can verify the generated DBH at the pipeline level without reaching
// into a sub-module path.
export { measureGeneratedDbhCm } from './geometry/index.js';

// ─────────────────────────────────────────────────────────────────────────────
// Deterministic pipeline defaults (DEC-080, DEC-081)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Attractor density, points per cubic metre of crown volume (DEC-080).
 *
 * The attractor count drives the branching detail of Space Colonization: more
 * points → finer ramification. 0.6 pts/m³ gives a botanically credible fill for
 * the temperate-hardwood crowns of the MVP species (a ~450 m³ mature maple crown
 * → ~270 attractors → a few hundred internodes across three branch orders)
 * while keeping the grow + mesh cost low. The count is `round(volume · density)`,
 * always ≥ 1, so it is a pure deterministic function of the dimensions.
 */
const ATTRACTOR_DENSITY_PER_M3 = 0.6;

/**
 * Target number of internodes spanning the crown along its largest axis
 * (DEC-081). The growth step D — the segment length added per step and the
 * characteristic internode length — is `crownSize / TARGET_INTERNODE_COUNT`, so
 * the crown is resolved into ~12 internodes across its widest extent. Larger →
 * finer (more, shorter internodes); this value balances credible detail against
 * cost.
 */
const TARGET_INTERNODE_COUNT = 12;

/**
 * `influenceRadius` (d_i) as a multiple of the growth step (DEC-081). A node is
 * influenced by attractors within d_i; at 8·D the open crown is well covered so
 * colonization does not stall, while branches still compete locally.
 */
const INFLUENCE_RADIUS_STEPS = 8;

/**
 * `killDistance` (d_k) as a multiple of the growth step (DEC-081). An attractor
 * is consumed once a node comes within d_k; 1.6·D leaves a branch roughly one
 * internode of clearance around each consumed point. MUST be < influenceRadius
 * (the paper's d_k < d_i, enforced by the growth module).
 */
const KILL_DISTANCE_STEPS = 1.6;

/**
 * Safety margin (in growth steps) added to the iteration cap (DEC-081). The cap
 * is generous: enough steps to traverse the full vertical span plus twice the
 * crown size, plus this margin. Growth normally halts earlier (no live attractor
 * reachable); the cap only guards against a pathological non-terminating fill.
 */
const ITERATION_MARGIN_STEPS = 40;

/**
 * Derive the Space Colonization parameters from the crown envelope size, purely
 * and deterministically (DEC-081). Everything scales off the crown's largest
 * diameter so the parameters are self-consistent across species and tree sizes:
 *   crownSize       = 2 · max(radii)           (largest crown diameter, m)
 *   growthStep D    = crownSize / TARGET_INTERNODE_COUNT
 *   influenceRadius = INFLUENCE_RADIUS_STEPS · D
 *   killDistance    = KILL_DISTANCE_STEPS · D   (< influenceRadius by construction)
 *   maxIterations   = ceil((verticalSpan + 2·crownSize) / D) + margin
 */
function deriveColonizationParams(env: CrownEnvelope): SpaceColonizationParams {
  const maxRadius = Math.max(env.radii.x, env.radii.y, env.radii.z);
  const crownSize = 2 * maxRadius;
  const growthStep = crownSize / TARGET_INTERNODE_COUNT;
  const influenceRadius = INFLUENCE_RADIUS_STEPS * growthStep;
  const killDistance = KILL_DISTANCE_STEPS * growthStep;
  // Vertical reach from the ground to the crown apex (the highest a node can be).
  const verticalSpan = env.center.y + env.radii.y;
  const maxIterations =
    Math.ceil((verticalSpan + 2 * crownSize) / growthStep) + ITERATION_MARGIN_STEPS;
  return { influenceRadius, killDistance, growthStep, maxIterations };
}

/**
 * Choose the deterministic attractor count from the crown volume and density
 * (DEC-080). Ellipsoid volume = 4/3·π·rx·ry·rz; count = round(volume · density),
 * clamped to ≥ 1 so even a tiny crown gets at least one attraction point.
 */
function attractorCountFor(env: CrownEnvelope): number {
  const volume = (4 / 3) * Math.PI * env.radii.x * env.radii.y * env.radii.z;
  return Math.max(1, Math.round(volume * ATTRACTOR_DENSITY_PER_M3));
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Generate a complete tree from `species + context + seed`.
 *
 * Deterministic: identical `opts` always yield a structurally identical
 * {@link GeneratedTree}. Each pipeline stage receives an independent forked Rng
 * so the stages stay decorrelated yet fully reproducible (DEC-030).
 */
export function generateTree(opts: GenerateOptions): GeneratedTree {
  const rng = mulberry32(opts.seed);

  // 1. The "what": species + context → external dimensions (Tallo allometry).
  const dimensions = getTargetDimensions(opts.species, opts.context);

  // 2. Crown envelope (volume to colonize), driven purely by the dimensions.
  const envelope = buildEnvelope(dimensions, opts.species);

  // 3. Attraction points: a deterministic count from crown volume · density,
  //    sampled inside the envelope on a private sub-stream.
  const attractionPointCount = attractorCountFor(envelope);
  const attractors = sampleAttractionPoints(envelope, attractionPointCount, rng.fork());

  // 4. Grow the skeleton (Space Colonization), params derived from crown size.
  const params = deriveColonizationParams(envelope);
  const tree = growSkeleton(envelope, attractors, dimensions.trunkHeightM, params, rng.fork());

  // 5. Size every internode (pipe model) so the trunk diameter at breast height
  //    matches the allometric target DBH.
  assignPipeModelRadii(tree, dimensions.dbhCm);

  // 6. Build the three non-overlapping LOD meshes (leaf jitter on a sub-stream).
  const mesh = buildTreeMesh(tree, rng.fork());

  return {
    species: opts.species,
    seed: opts.seed,
    dimensions,
    envelope,
    attractionPointCount,
    tree,
    mesh,
  };
}

/**
 * Generate a tree and serialize it to a deterministic binary glTF (GLB).
 *
 * `generateGlb(opts)` twice with the same `opts` returns byte-identical bytes;
 * a different seed (or species/context) yields different bytes.
 */
export function generateGlb(opts: GenerateOptions): Uint8Array {
  const generated = generateTree(opts);
  return exportGlb(generated.mesh, { species: generated.species, seed: generated.seed });
}
