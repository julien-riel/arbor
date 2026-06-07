/**
 * T6 — Pipe model (Shinozaki et al. 1964) for Arbor.
 *
 * The pipe model closes the loop between the allometric DBH target (T3) and the
 * grown skeleton (T5): it sizes the radius of every internode so the wood
 * cross-section a node carries is proportional to the leaf mass it serves, and
 * calibrates a single global scale so the trunk DIAMETER at breast height
 * (1.3 m) equals the target DBH (AGENTS.md §1 note 2, §3 T6).
 *
 * Formulation (DEC-020, area-additive, exponent 2):
 *   - each terminal leaf-bearing twig is assigned a UNIT cross-section area A0;
 *   - an internal node's area is the SUM of its children's areas
 *       area(node) = Σ area(children)
 *     (Shinozaki's conservation of pipe cross-section; equivalent to "a parent
 *     pipe bundles its children's pipes");
 *   - the unscaled area at breast height is read by linear interpolation along
 *     the order-0 trunk between the two internodes spanning 1.3 m;
 *   - ONE global scale `k` is chosen so that, after scaling, the DIAMETER at
 *     1.3 m equals the target: with target radius R = (DBH_cm/100)/2 and unscaled
 *     breast-height area A_bh, we need π·(√(k·A_bh/π))² = π·R², i.e.
 *       k = π·R² / A_bh;
 *   - finally radiusM = √(k·area / π) on every node, clamped to a minimum twig
 *     radius so the finest twigs stay meshable (never zero radius).
 *
 * Pure mutation of the MTG: writes `radiusM` (and confirms `isLeafBearing` on the
 * terminal twigs) on the Internode-scale props. No randomness, no clock.
 */

import { BREAST_HEIGHT_M, MtgScale } from '../core/types.js';
import type { MtgTree, SkeletonNode } from '../core/types.js';
import { collectSkeletonNodes } from '../core/mtg/index.js';

/**
 * Unit cross-section area assigned to a single terminal leaf-bearing twig. The
 * absolute value is irrelevant — the global DBH calibration rescales everything —
 * but a value of 1 keeps the intermediate areas readable and well-conditioned.
 */
const UNIT_LEAF_AREA = 1;

/**
 * Minimum twig radius (m). The finest terminal twigs are clamped to this so the
 * cylinder mesher never produces a zero-radius (degenerate) segment. ~2 mm is a
 * botanically plausible terminal-twig radius and far below any trunk radius, so
 * it does not perturb the DBH calibration.
 */
const MIN_TWIG_RADIUS_M = 0.002;

/**
 * Assign a pipe-model radius (m) to every internode of the skeleton and calibrate
 * the global scale so the trunk diameter at 1.3 m equals `targetDbhCm`.
 *
 * Mutates `tree` in place: sets `radiusM` on every Internode-scale node and marks
 * the terminal twigs `isLeafBearing`. Idempotent for a fixed skeleton + target.
 *
 * @param tree         The grown skeleton (Internode scale carries SkeletonNodeProps).
 * @param targetDbhCm  The allometric target diameter at breast height, in cm.
 */
export function assignPipeModelRadii(tree: MtgTree, targetDbhCm: number): void {
  if (!(targetDbhCm > 0)) {
    throw new RangeError(`assignPipeModelRadii requires targetDbhCm > 0, got ${targetDbhCm}`);
  }

  const skeleton = collectSkeletonNodes(tree);
  if (skeleton.length === 0) {
    return; // nothing to size
  }

  const byId = new Map<number, SkeletonNode>();
  for (const n of skeleton) byId.set(n.id, n);

  // Internode-scale children of a node (restricted to the skeleton).
  const childrenOf = (id: number): SkeletonNode[] =>
    tree
      .children(id)
      .filter((c) => c.scale === MtgScale.Internode)
      .map((c) => byId.get(c.id))
      .filter((c): c is SkeletonNode => c !== undefined);

  // ── 1. Unscaled areas, tips → down ──────────────────────────────────────────
  // Post-order: a node's area needs its children's areas first. We compute it
  // with an explicit stack to avoid recursion depth limits on tall trees.
  const unscaledArea = new Map<number, number>();
  computeAreas(skeleton, childrenOf, unscaledArea);

  // Confirm the terminal twigs are flagged leaf-bearing (growth sets this; we
  // assert/repair it here so leaf placement in the mesher is well-defined).
  for (const n of skeleton) {
    if (childrenOf(n.id).length === 0) {
      n.props.isLeafBearing = true;
    }
  }

  // ── 2. Unscaled area at breast height (1.3 m) along the order-0 trunk ────────
  const breastArea = unscaledAreaAtBreastHeight(skeleton, byId, unscaledArea);

  // ── 3. Global scale so DIAMETER at 1.3 m == targetDbhCm ──────────────────────
  // Target radius in metres: half the diameter, cm → m.
  const targetRadiusM = targetDbhCm / 100 / 2;
  // k chosen so √(k·breastArea/π) == targetRadiusM ⇒ k = π·R² / breastArea.
  // Fall back to a unit scale if the trunk never crosses 1.3 m (degenerate input)
  // so we still emit positive radii.
  const scale = breastArea > 0 ? (Math.PI * targetRadiusM * targetRadiusM) / breastArea : 1;

  // ── 4. radiusM = √(k·area/π), clamped to the min twig radius ─────────────────
  for (const n of skeleton) {
    const area = unscaledArea.get(n.id) ?? UNIT_LEAF_AREA;
    const radius = Math.sqrt((scale * area) / Math.PI);
    n.props.radiusM = Math.max(radius, MIN_TWIG_RADIUS_M);
  }
}

/**
 * Measure the generated DBH: the trunk DIAMETER (cm) at 1.3 m, by linear
 * interpolation of `radiusM` along the order-0 trunk between the two internodes
 * spanning breast height. Returns 0 if the trunk never crosses 1.3 m.
 *
 * Must be called AFTER {@link assignPipeModelRadii} (it reads `radiusM`).
 */
export function measureGeneratedDbhCm(tree: MtgTree): number {
  const skeleton = collectSkeletonNodes(tree);
  if (skeleton.length === 0) return 0;
  const byId = new Map<number, SkeletonNode>();
  for (const n of skeleton) byId.set(n.id, n);

  const radiusAtBreast = interpolateTrunkRadiusAtBreastHeight(skeleton, byId);
  if (radiusAtBreast === null) return 0;
  // radius (m) → diameter (cm): ×2 (radius→diameter) ×100 (m→cm).
  return radiusAtBreast * 2 * 100;
}

// ─────────────────────────────────────────────────────────────────────────────
// Internals
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fill `out` with the unscaled pipe area of every node: terminal twigs get the
 * unit leaf area, internal nodes the sum of their children's areas. Iterative
 * post-order (children resolved before parent) so it is safe on deep skeletons.
 */
function computeAreas(
  skeleton: SkeletonNode[],
  childrenOf: (id: number) => SkeletonNode[],
  out: Map<number, number>,
): void {
  // Post-order traversal from the scale roots (nodes whose intra-scale parent is
  // not itself a skeleton node). Two-phase: push with a "processed" flag so a
  // node is finalized only after its children.
  const ids = new Set(skeleton.map((n) => n.id));
  const roots = skeleton.filter((n) => n.parentId === null || !ids.has(n.parentId));

  type Frame = { node: SkeletonNode; expanded: boolean };
  const stack: Frame[] = roots.map((node) => ({ node, expanded: false }));

  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    const kids = childrenOf(frame.node.id);
    if (!frame.expanded) {
      frame.expanded = true;
      for (const child of kids) {
        stack.push({ node: child, expanded: false });
      }
      continue;
    }
    // All children have been finalized (they were pushed above this frame and
    // popped before we return to it). Now finalize this node.
    stack.pop();
    if (kids.length === 0) {
      out.set(frame.node.id, UNIT_LEAF_AREA);
    } else {
      let sum = 0;
      for (const child of kids) {
        sum += out.get(child.id) ?? UNIT_LEAF_AREA;
      }
      out.set(frame.node.id, sum);
    }
  }

  // Safety net: any node not reached (impossible for a well-formed forest) gets
  // the unit area so every node ends up sized.
  for (const n of skeleton) {
    if (!out.has(n.id)) out.set(n.id, UNIT_LEAF_AREA);
  }
}

/**
 * Linearly interpolate the unscaled area along the order-0 trunk at breast
 * height. Walks the order-0 segments (parent→child, both order 0) and finds the
 * one straddling 1.3 m, interpolating the unscaled area by the height fraction.
 * Falls back to the lowest trunk node's area if 1.3 m is below the first segment,
 * or the highest order-0 area if it is above the trunk (degenerate skeletons).
 */
function unscaledAreaAtBreastHeight(
  skeleton: SkeletonNode[],
  byId: Map<number, SkeletonNode>,
  unscaledArea: Map<number, number>,
): number {
  const segment = trunkSegmentSpanning(skeleton, byId, BREAST_HEIGHT_M);
  if (segment !== null) {
    const { lower, upper, t } = segment;
    const aLower = unscaledArea.get(lower.id) ?? UNIT_LEAF_AREA;
    const aUpper = unscaledArea.get(upper.id) ?? UNIT_LEAF_AREA;
    return aLower + t * (aUpper - aLower);
  }
  // Fallback: use the maximal order-0 area (the trunk base) so we still calibrate
  // against the thickest part of the stem.
  let maxArea = 0;
  for (const n of skeleton) {
    if (n.props.branchOrder === 0) {
      maxArea = Math.max(maxArea, unscaledArea.get(n.id) ?? UNIT_LEAF_AREA);
    }
  }
  return maxArea;
}

/**
 * Linearly interpolate `radiusM` along the order-0 trunk at breast height. Same
 * segment-finding logic as the area interpolation, but on the already-scaled
 * radii. Returns null if no order-0 segment straddles 1.3 m.
 */
function interpolateTrunkRadiusAtBreastHeight(
  skeleton: SkeletonNode[],
  byId: Map<number, SkeletonNode>,
): number | null {
  const segment = trunkSegmentSpanning(skeleton, byId, BREAST_HEIGHT_M);
  if (segment === null) return null;
  const { lower, upper, t } = segment;
  const rLower = lower.props.radiusM ?? 0;
  const rUpper = upper.props.radiusM ?? 0;
  return rLower + t * (rUpper - rLower);
}

/**
 * Find the order-0 trunk segment (a parent→child pair, both branchOrder 0) whose
 * height span [yLower, yUpper] contains `height`, and the interpolation fraction
 * `t ∈ [0,1]` from the lower to the upper node at `height`. `lower`/`upper` are
 * ordered by y so `t` is always well-defined regardless of growth direction.
 * Returns null if no such segment exists (the trunk never crosses `height`).
 */
function trunkSegmentSpanning(
  skeleton: SkeletonNode[],
  byId: Map<number, SkeletonNode>,
  height: number,
): { lower: SkeletonNode; upper: SkeletonNode; t: number } | null {
  let best: { lower: SkeletonNode; upper: SkeletonNode; t: number } | null = null;
  let bestSpanLow = Infinity;
  for (const node of skeleton) {
    if (node.props.branchOrder !== 0 || node.parentId === null) continue;
    const parent = byId.get(node.parentId);
    if (parent === undefined || parent.props.branchOrder !== 0) continue;
    const yParent = parent.props.position.y;
    const yNode = node.props.position.y;
    const yLow = Math.min(yParent, yNode);
    const yHigh = Math.max(yParent, yNode);
    if (yHigh <= yLow) continue; // zero-height segment, skip
    if (height < yLow || height > yHigh) continue;
    // Prefer the LOWEST segment that contains `height` (the first trunk crossing,
    // closest to the stem base — the canonical DBH location).
    if (yLow < bestSpanLow) {
      const lower = yParent <= yNode ? parent : node;
      const upper = yParent <= yNode ? node : parent;
      const t =
        (height - lower.props.position.y) / (upper.props.position.y - lower.props.position.y);
      best = { lower, upper, t };
      bestSpanLow = yLow;
    }
  }
  return best;
}
