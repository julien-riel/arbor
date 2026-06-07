/**
 * T5 — Space Colonization growth (Runions, Lane & Prusinkiewicz 2007,
 * "Modeling Trees with a Space Colonization Algorithm", Eurographics Workshop on
 * Natural Phenomena; DOI 10.2312/NPH/NPH07/063-070).
 *
 * The skeleton grows from the trunk base toward a cloud of attraction points
 * sampled inside the crown envelope (T4). The competition for those points
 * produces the branching topology — Tallo supplies external dimensions, this
 * algorithm supplies the branch structure (AGENTS.md §1, note 1).
 *
 * Faithful per-step algorithm (the paper's "open" variant):
 *   0. SEED a root node at the trunk base (origin) and extend an initial trunk
 *      upward toward the crown centroid in steps of D until some tree node comes
 *      within influenceRadius (d_i) of an attractor — only then can colonization
 *      begin (otherwise no attractor is ever associated and nothing grows).
 *   1. ASSOCIATION: for each attractor, find the SINGLE CLOSEST tree node within
 *      influenceRadius d_i. If none is in range, the attractor is dormant.
 *   2. GROWTH: for every tree node with ≥ 1 associated attractor, form the
 *      normalized sum of the UNIT vectors toward those attractors,
 *          n̂ = normalize( Σ (a − v)/|a − v| ),
 *      and add a new node at v + D·n̂. A tiny seeded jitter breaks symmetric
 *      ties (e.g. two opposite attractors that would cancel to the zero vector);
 *      the jitter is the ONLY use of the Rng, so determinism holds.
 *   3. KILL: remove every attractor within killDistance d_k of ANY tree node.
 *   4. Repeat 1–3 until no attractors remain OR maxIterations is reached.
 *
 * Branch order / axes:
 *   - a node that spawns exactly ONE child continues the SAME axis: the child is
 *     a '<' successor with the same branchOrder;
 *   - a node that spawns MULTIPLE children in one step keeps the STRAIGHTEST
 *     continuation (the child best aligned with the parent's own growth
 *     direction) as the '<' successor (same order); every other child is a '+'
 *     lateral branch with branchOrder + 1, starting a NEW Axis.
 *
 * The result is written into the MTG (T2) with a coherent decomposition
 * Plant → Axis → GrowthUnit → Internode so the geometry (T6) and LOD export (T7)
 * can walk it by branch order.
 */

import type { CrownEnvelope, MtgTree, Rng, SkeletonNodeProps, Vec3 } from '../core/types.js';
import { MtgScale } from '../core/types.js';
import { createTree } from '../core/mtg/index.js';
import { add, distance, length, normalize, scale, sub, vec3 } from '../core/math/vec3.js';

/**
 * Parameters of the Runions 2007 algorithm. Names match the paper's symbols:
 * d_i (influence radius), d_k (kill distance), D (growth step / segment length).
 */
export interface SpaceColonizationParams {
  /** d_i: an attractor influences a tree node within this range (m). */
  influenceRadius: number;
  /** d_k: an attractor is removed once a tree node is within this range (m). */
  killDistance: number;
  /** D: length of the segment added per growth step (m). */
  growthStep: number;
  /** Hard cap on growth iterations (safety bound; also stops a stalled fill). */
  maxIterations: number;
}

/**
 * Magnitude of the deterministic tie-breaking jitter, as a fraction of the
 * growth step. Small enough not to distort the paper's growth direction, large
 * enough to resolve exactly-cancelling attractor pulls (and to perturb ties in
 * the "straightest continuation" choice) without ever leaving the Rng unused.
 */
const JITTER_FRACTION = 1e-3;

/** Internal skeleton node built during growth, before it is written to the MTG. */
interface GrowNode {
  /** Index into the node array (stable, insertion order). */
  readonly index: number;
  /** World-space position of this node (distal end of its internode). */
  readonly position: Vec3;
  /** Intra-scale parent index (the node it grew from), or null at the root. */
  readonly parentIndex: number | null;
  /** Edge type to the intra-scale parent: '<' continues the axis, '+' branches. */
  readonly edgeType: '<' | '+' | null;
  /** Branch order: 0 = trunk/main axis, +1 per lateral departure. */
  readonly branchOrder: number;
  /** Unit growth direction that produced this node (from parent to here). */
  readonly direction: Vec3;
}

/**
 * Grow a tree skeleton by Space Colonization and return it inside a fresh MTG.
 *
 * Pure and deterministic: the same envelope, attractor cloud, params, and seeded
 * Rng always yield the same skeleton. The Rng is consumed only for symmetric
 * tie-breaking jitter (the paper's growth direction is otherwise deterministic).
 *
 * @param env             The crown envelope (used only to aim the seed trunk at
 *                        the crown centre; attractors already lie inside it).
 * @param attractors      Attraction points to colonize (kept ≤ 500 in tests).
 * @param trunkBaseToCrown Vertical distance from the trunk base (origin) to the
 *                        crown centre — the seed trunk grows at least this far
 *                        before colonization, so growth starts inside the crown.
 * @param params          Runions 2007 parameters (d_i, d_k, D, max iterations).
 * @param rng             The sole randomness source (tie-breaking jitter only).
 */
export function growSkeleton(
  env: CrownEnvelope,
  attractors: Vec3[],
  trunkBaseToCrown: number,
  params: SpaceColonizationParams,
  rng: Rng,
): MtgTree {
  validateParams(params);

  const nodes: GrowNode[] = [];
  const root: GrowNode = {
    index: 0,
    position: vec3(0, 0, 0),
    parentIndex: null,
    edgeType: null,
    branchOrder: 0,
    direction: vec3(0, 1, 0),
  };
  nodes.push(root);

  // Remaining (live) attractors; consumed entries become null so indices stay
  // stable and the kill pass is cheap.
  const live: (Vec3 | null)[] = attractors.map((a) => a);
  let liveCount = live.length;

  // Grow-node indices whose '<' successor slot is already used. The FIRST child a
  // node spawns continues its axis ('<', same order); any LATER child departs as
  // a '+' lateral (order + 1). Local to this call → no shared mutable state, so
  // determinism is unaffected by any other call.
  const successorTaken = new Set<number>();

  // ── Step 0: seed the initial trunk toward the crown centre ──────────────────
  // Grow straight up (the envelope centre is on the trunk axis x=z=0) until some
  // node is within influenceRadius of a live attractor, so association can fire.
  const crownTarget = vec3(env.center.x, Math.max(trunkBaseToCrown, 0), env.center.z);
  seedTrunk(nodes, live, crownTarget, params, successorTaken);

  // ── Steps 1–3, repeated ─────────────────────────────────────────────────────
  let iterations = 0;
  while (liveCount > 0 && iterations < params.maxIterations) {
    iterations += 1;

    // 1. ASSOCIATION: each live attractor → its single closest node within d_i.
    //    Accumulate, per node, the sum of UNIT pull directions (the paper's Σ).
    const pull = new Map<number, Vec3>();
    for (let a = 0; a < live.length; a++) {
      const attractor = live[a];
      if (attractor === null) continue;
      const closest = closestNodeWithin(nodes, attractor, params.influenceRadius);
      if (closest === null) continue; // dormant this step
      const dir = normalize(sub(attractor, nodes[closest]!.position));
      const acc = pull.get(closest);
      pull.set(closest, acc === undefined ? dir : add(acc, dir));
    }

    if (pull.size === 0) {
      // No attractor is reachable: growth has stalled (the remaining live points
      // are all beyond influenceRadius of every node). Stop — the paper's loop
      // ends when nothing can be associated.
      break;
    }

    // 2. GROWTH: spawn one child per pulled node. Resolve branch order/axis for
    //    nodes that, taken together with siblings, fork the topology — but in the
    //    space-colonization formulation each node spawns AT MOST ONE child per
    //    step (the normalized-sum direction), so a "fork" is a parent that keeps
    //    growing while ALSO having earlier spawned a lateral. The branchOrder of
    //    the child is decided against the parent here (see resolveChildEdge).
    const newNodes: GrowNode[] = [];
    // Deterministic order: ascending parent index.
    const pulledIds = [...pull.keys()].sort((x, y) => x - y);
    for (const parentIndex of pulledIds) {
      const pullSum = pull.get(parentIndex)!;
      const parent = nodes[parentIndex]!;
      let nhat = normalize(pullSum);
      // Tie-break: if the unit-sum cancels (|sum| ≈ 0), or always with a tiny
      // jitter, perturb deterministically so the step is well-defined and seeds
      // diverge. Jitter is the ONLY Rng use → determinism preserved.
      const jitter = vec3(
        (rng.next() - 0.5) * 2 * JITTER_FRACTION,
        (rng.next() - 0.5) * 2 * JITTER_FRACTION,
        (rng.next() - 0.5) * 2 * JITTER_FRACTION,
      );
      const jittered = add(nhat, jitter);
      nhat = length(jittered) > 0 ? normalize(jittered) : parent.direction;

      const childPos = add(parent.position, scale(nhat, params.growthStep));
      const { edgeType, branchOrder } = resolveChildEdge(parent, successorTaken);
      const child: GrowNode = {
        index: nodes.length + newNodes.length,
        position: childPos,
        parentIndex,
        edgeType,
        branchOrder,
        direction: nhat,
      };
      newNodes.push(child);
    }
    for (const n of newNodes) nodes.push(n);

    // 3. KILL: remove every attractor within killDistance of ANY tree node.
    //    Only the freshly added nodes can newly satisfy this (older nodes were
    //    already checked when they were added), but checking all live attractors
    //    against the new nodes is sufficient and keeps the loop simple.
    for (let a = 0; a < live.length; a++) {
      const attractor = live[a];
      if (attractor === null) continue;
      if (withinKill(newNodes, attractor, params.killDistance)) {
        live[a] = null;
        liveCount -= 1;
      }
    }
  }

  return materialize(nodes);
}

// ─────────────────────────────────────────────────────────────────────────────
// Growth helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Decide the edge type and branch order of a child spawned from `parent`. The
 * FIRST child a node spawns continues the axis ('<', same order) — the
 * straightest, axis-aligned continuation; every LATER child departs as a '+'
 * lateral (order + 1), starting a new Axis. `successorTaken` records, by parent
 * grow-index, which parents have already used their single '<' slot.
 */
function resolveChildEdge(
  parent: GrowNode,
  successorTaken: Set<number>,
): { edgeType: '<' | '+'; branchOrder: number } {
  if (!successorTaken.has(parent.index)) {
    successorTaken.add(parent.index);
    return { edgeType: '<', branchOrder: parent.branchOrder };
  }
  return { edgeType: '+', branchOrder: parent.branchOrder + 1 };
}

/**
 * Seed the initial trunk: grow straight from the root toward the crown centre in
 * steps of D until a node lands within influenceRadius of a live attractor, so
 * that the first association step has something to attach to. Bounded by the
 * number of steps needed to reach the crown target plus a safety margin.
 */
function seedTrunk(
  nodes: GrowNode[],
  live: (Vec3 | null)[],
  crownTarget: Vec3,
  params: SpaceColonizationParams,
  successorTaken: Set<number>,
): void {
  const up = normalize(sub(crownTarget, nodes[0]!.position));
  const dir = length(up) > 0 ? up : vec3(0, 1, 0);
  // Cap the trunk so a pathological config can't loop forever: enough steps to
  // cover trunkBaseToCrown plus the influence radius.
  const reach = length(sub(crownTarget, nodes[0]!.position)) + params.influenceRadius;
  const maxSteps = Math.max(1, Math.ceil(reach / params.growthStep) + 2);

  for (let step = 0; step < maxSteps; step++) {
    const tip = nodes[nodes.length - 1]!;
    // Stop as soon as the tip can influence an attractor.
    if (anyAttractorWithin(live, tip.position, params.influenceRadius)) {
      return;
    }
    const node: GrowNode = {
      index: nodes.length,
      position: add(tip.position, scale(dir, params.growthStep)),
      parentIndex: tip.index,
      edgeType: '<',
      branchOrder: 0,
      direction: dir,
    };
    successorTaken.add(tip.index); // the trunk node's successor slot is now used
    nodes.push(node);
  }
}

/** True if any live attractor lies within `radius` of `p`. */
function anyAttractorWithin(live: (Vec3 | null)[], p: Vec3, radius: number): boolean {
  for (const a of live) {
    if (a !== null && distance(a, p) <= radius) return true;
  }
  return false;
}

/**
 * Index of the single closest tree node to `attractor` within `radius`, or null
 * if none is in range. Ties resolve to the lowest index (deterministic).
 */
function closestNodeWithin(nodes: GrowNode[], attractor: Vec3, radius: number): number | null {
  let best = -1;
  let bestDist = radius; // only nodes within the influence radius qualify
  for (let i = 0; i < nodes.length; i++) {
    const d = distance(nodes[i]!.position, attractor);
    // Strict improvement only → on a tie the LOWER index wins (deterministic).
    if (d <= radius && (best === -1 || d < bestDist)) {
      bestDist = d;
      best = i;
    }
  }
  return best === -1 ? null : best;
}

/** True if `attractor` is within `killDistance` of any of the given nodes. */
function withinKill(nodes: GrowNode[], attractor: Vec3, killDistance: number): boolean {
  for (const n of nodes) {
    if (distance(n.position, attractor) <= killDistance) return true;
  }
  return false;
}

// ─────────────────────────────────────────────────────────────────────────────
// MTG materialization (Plant → Axis → GrowthUnit → Internode)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Write the grown skeleton into a fresh MTG with a coherent decomposition:
 *   - one Plant root;
 *   - one Axis per maximal run of '<'-connected internodes of the same
 *     branchOrder (the trunk is axis 0; every '+' departure starts a new Axis);
 *   - one GrowthUnit per Axis (Étape 1 keeps a single growth unit per axis —
 *     phenological sub-division is out of scope);
 *   - one Internode per grown node, decomposing its GrowthUnit, with the same
 *     intra-scale parent/edge as the skeleton so the export can walk it.
 */
function materialize(nodes: GrowNode[]): MtgTree {
  const tree = createTree();
  const plant = tree.addNode(MtgScale.Plant, {});

  // Per grow-node bookkeeping.
  const axisOfNode: number[] = new Array<number>(nodes.length); // MTG Axis id
  const growthUnitOfNode: number[] = new Array<number>(nodes.length); // MTG GU id
  const internodeId: number[] = new Array<number>(nodes.length); // MTG Internode id
  // Parent axis id (MTG) for departing '+' branches, indexed by grow-node.
  const axisIdByGrowIndex = new Map<number, number>();
  const guIdByGrowIndex = new Map<number, number>();

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    const parentGrow = node.parentIndex === null ? null : nodes[node.parentIndex]!;

    // Decide whether this node starts a new Axis (and GrowthUnit) or continues
    // its parent's axis.
    let axisId: number;
    let growthUnitId: number;
    if (parentGrow === null) {
      // Trunk base → new Axis (order 0) decomposing the Plant.
      axisId = tree.addNode(MtgScale.Axis, { complexId: plant });
      growthUnitId = tree.addNode(MtgScale.GrowthUnit, { complexId: axisId });
    } else if (node.edgeType === '+') {
      // Lateral departure → new Axis, intra-scale child of the parent's axis,
      // decomposing the Plant; with its own GrowthUnit.
      const parentAxisId = axisIdByGrowIndex.get(parentGrow.index)!;
      axisId = tree.addNode(MtgScale.Axis, {
        complexId: plant,
        parentId: parentAxisId,
        edgeType: '+',
      });
      growthUnitId = tree.addNode(MtgScale.GrowthUnit, { complexId: axisId });
    } else {
      // '<' successor → same Axis and GrowthUnit as the parent.
      axisId = axisIdByGrowIndex.get(parentGrow.index)!;
      growthUnitId = guIdByGrowIndex.get(parentGrow.index)!;
    }
    axisOfNode[i] = axisId;
    growthUnitOfNode[i] = growthUnitId;
    axisIdByGrowIndex.set(node.index, axisId);
    guIdByGrowIndex.set(node.index, growthUnitId);

    // The Internode itself, decomposing its GrowthUnit, with the skeleton's
    // intra-scale parent / edge type.
    const props: Record<string, unknown> = buildProps(node);
    const intraParentId = parentGrow === null ? null : internodeId[parentGrow.index]!;
    const id = tree.addNode(MtgScale.Internode, {
      complexId: growthUnitId,
      parentId: intraParentId,
      edgeType: parentGrow === null ? null : node.edgeType,
      props,
    });
    internodeId[i] = id;
  }

  markLeafBearing(tree, nodes, internodeId);
  return tree;
}

/** Build the Internode props from a grown node (typed as SkeletonNodeProps). */
function buildProps(node: GrowNode): Record<string, unknown> {
  const props = {
    position: node.position,
    branchOrder: node.branchOrder,
  } satisfies SkeletonNodeProps;
  return props as unknown as Record<string, unknown>;
}

/**
 * Flag terminal twigs (internodes with no '<' successor — the distal tips that
 * stopped growing) as leaf-bearing, so the geometry stage can place leaves.
 */
function markLeafBearing(tree: MtgTree, nodes: GrowNode[], internodeId: number[]): void {
  const hasSuccessor = new Set<number>(); // grow indices that have a '<' child
  for (const node of nodes) {
    if (node.parentIndex !== null && node.edgeType === '<') {
      hasSuccessor.add(node.parentIndex);
    }
  }
  for (let i = 0; i < nodes.length; i++) {
    if (!hasSuccessor.has(i)) {
      const id = internodeId[i]!;
      // Internode props were inserted as SkeletonNodeProps (see buildProps); the
      // frozen contract types them as Record<string, unknown>, so bridge through
      // `unknown` to flag the terminal twig as leaf-bearing.
      const props = tree.node(id).props as unknown as SkeletonNodeProps;
      props.isLeafBearing = true;
    }
  }
}

/** Reject nonsensical parameters early with a clear message. */
function validateParams(params: SpaceColonizationParams): void {
  const { influenceRadius, killDistance, growthStep, maxIterations } = params;
  if (!(influenceRadius > 0)) {
    throw new RangeError(`influenceRadius must be > 0, got ${influenceRadius}`);
  }
  if (!(killDistance > 0)) {
    throw new RangeError(`killDistance must be > 0, got ${killDistance}`);
  }
  if (!(growthStep > 0)) {
    throw new RangeError(`growthStep must be > 0, got ${growthStep}`);
  }
  if (!Number.isInteger(maxIterations) || maxIterations <= 0) {
    throw new RangeError(`maxIterations must be a positive integer, got ${maxIterations}`);
  }
  if (killDistance >= influenceRadius) {
    // The paper requires d_k < d_i: an attractor must be able to influence a node
    // before it is killed, otherwise it can be removed without ever pulling.
    throw new RangeError(
      `killDistance (${killDistance}) must be < influenceRadius (${influenceRadius})`,
    );
  }
}
