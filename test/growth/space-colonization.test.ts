/**
 * T5 — Space Colonization growth (Runions, Lane & Prusinkiewicz 2007,
 * "Modeling Trees with a Space Colonization Algorithm").
 *
 * Tests written FIRST (TDD). They encode the AGENTS.md §3 "Done quand" criteria
 * for T5 AND the scientific invariants the algorithm must satisfy. Each
 * invariant-guarding assertion is written so that it would FAIL if the invariant
 * were violated (a faithful implementation passes; a broken one does not):
 *
 *  - a credible skeleton fills the envelope: most attractors are consumed
 *    (killed), the node count grows well past the seed trunk, and the branch
 *    order reaches ≥ 2 (real branching, not a single stick);
 *  - topology: more than one branch (axis), max branch order > 0, NO orphan
 *    internodes (every non-root Internode has an intra-scale parent reachable
 *    from the trunk base), all positions finite and within/near the envelope;
 *  - the MTG decomposition is coherent (Plant → Axis → GrowthUnit → Internode)
 *    so the LOD export can walk it: a single Plant root, ≥ 1 Axis, every
 *    Internode decomposes a GrowthUnit, every '+' Internode marks a new Axis;
 *  - the paper's growth rule: a node with associated attractors steps toward the
 *    NORMALIZED SUM OF UNIT directions by exactly `growthStep`;
 *  - DETERMINISM (non-negotiable): same seed + attractors + params ⇒ identical
 *    skeleton (compare every node position).
 */

import { describe, it, expect } from 'vitest';
import { MtgScale } from '../../src/core/types.js';
import type { CrownEnvelope, SkeletonNode, Vec3 } from '../../src/core/types.js';
import { growSkeleton } from '../../src/growth/index.js';
import type { SpaceColonizationParams } from '../../src/growth/index.js';
import { mulberry32 } from '../../src/core/math/rng.js';
import { buildEnvelope, sampleAttractionPoints } from '../../src/envelope/index.js';
import {
  collectSkeletonNodes,
  nodesByBranchOrder,
} from '../../src/core/mtg/index.js';
import type { TargetDimensions } from '../../src/core/types.js';

/** A representative mature Acer saccharum-ish target (units: m, except dbhCm). */
const SUGAR_MAPLE: TargetDimensions = {
  heightM: 22,
  dbhCm: 55,
  crownRadiusM: 7,
  trunkHeightM: 6,
};

/** Default Space Colonization parameters tuned to the sugar-maple envelope. */
const PARAMS: SpaceColonizationParams = {
  influenceRadius: 6,
  killDistance: 1.5,
  growthStep: 0.7,
  maxIterations: 400,
};

/** trunkBaseToCrown = vertical distance from origin to the crown centre. */
function trunkBaseToCrown(env: CrownEnvelope): number {
  return env.center.y;
}

/** Normalised radial coordinate ρ = |(p - center) / radii|; ρ ≤ 1 ⇔ inside. */
function normalizedRadius(p: Vec3, env: CrownEnvelope): number {
  const nx = (p.x - env.center.x) / env.radii.x;
  const ny = (p.y - env.center.y) / env.radii.y;
  const nz = (p.z - env.center.z) / env.radii.z;
  return Math.sqrt(nx * nx + ny * ny + nz * nz);
}

function isFiniteVec(v: Vec3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

/** Build env + a modest attractor cloud (≤ 500) for the 30 s test budget. */
function setup(
  seed: number,
  count = 300,
): { env: CrownEnvelope; attractors: Vec3[] } {
  const env = buildEnvelope(SUGAR_MAPLE, 'acer_saccharum');
  const attractors = sampleAttractionPoints(env, count, mulberry32(seed));
  return { env, attractors };
}

describe('growSkeleton — fills the envelope (T5 "Done quand")', () => {
  it('consumes (kills) most attractors and grows the node count well past the seed trunk', () => {
    const { env, attractors } = setup(11, 300);
    const tree = growSkeleton(env, attractors, trunkBaseToCrown(env), PARAMS, mulberry32(7));
    const skeleton = collectSkeletonNodes(tree);

    // A trunk of a few segments would be << the node count of a filled crown.
    expect(skeleton.length).toBeGreaterThan(50);

    // Every attractor that was reached should pull a node within killDistance:
    // a credible fill leaves most attractors within killDistance of the skeleton
    // (i.e. they were consumed). Measure the fraction "covered".
    const covered = attractors.filter((a) =>
      skeleton.some((n) => dist(n.props.position, a) <= PARAMS.killDistance + 1e-6),
    ).length;
    expect(covered).toBeGreaterThan(attractors.length * 0.6);
  });

  it('reaches branch order ≥ 2 (real hierarchical branching, not one stick)', () => {
    const { env, attractors } = setup(11, 300);
    const tree = growSkeleton(env, attractors, trunkBaseToCrown(env), PARAMS, mulberry32(7));
    const groups = nodesByBranchOrder(tree);
    const maxOrder = Math.max(...groups.keys());
    expect(maxOrder).toBeGreaterThanOrEqual(2);
    // and order 0 (the trunk/main axis) exists
    expect(groups.has(0)).toBe(true);
  });
});

describe('growSkeleton — topology invariants', () => {
  it('produces more than one branch (axis) and a max branch order > 0', () => {
    const { env, attractors } = setup(3, 300);
    const tree = growSkeleton(env, attractors, trunkBaseToCrown(env), PARAMS, mulberry32(5));

    const axes = tree.nodesAtScale(MtgScale.Axis);
    expect(axes.length).toBeGreaterThan(1);

    const groups = nodesByBranchOrder(tree);
    expect(Math.max(...groups.keys())).toBeGreaterThan(0);
  });

  it('has NO orphan internodes: every non-root Internode is reachable from a trunk-base node', () => {
    const { env, attractors } = setup(3, 300);
    const tree = growSkeleton(env, attractors, trunkBaseToCrown(env), PARAMS, mulberry32(5));
    const skeleton = collectSkeletonNodes(tree);

    // Index skeleton nodes by id.
    const byId = new Map<number, SkeletonNode>();
    for (const n of skeleton) byId.set(n.id, n);

    // Roots of the Internode scale: nodes whose intra-scale parent is not itself
    // an Internode (the trunk base). There must be exactly one such root for a
    // single connected skeleton (one trunk).
    const roots = skeleton.filter((n) => n.parentId === null || !byId.has(n.parentId));
    expect(roots.length).toBe(1);

    // Walking parent pointers from every node must terminate at the single root
    // (no cycles, no dangling parent ids → no orphans).
    const root = roots[0]!;
    for (const n of skeleton) {
      let cursor: SkeletonNode | undefined = n;
      let hops = 0;
      while (cursor && cursor.id !== root.id) {
        const pid: number | null = cursor.parentId;
        expect(pid).not.toBeNull();
        cursor = pid === null ? undefined : byId.get(pid);
        hops += 1;
        expect(hops).toBeLessThanOrEqual(skeleton.length); // guards against cycles
      }
      expect(cursor?.id).toBe(root.id);
    }
  });

  it('keeps every position finite and within / near the envelope', () => {
    const { env, attractors } = setup(3, 300);
    const tree = growSkeleton(env, attractors, trunkBaseToCrown(env), PARAMS, mulberry32(5));
    const skeleton = collectSkeletonNodes(tree);

    for (const n of skeleton) {
      expect(isFiniteVec(n.props.position)).toBe(true);
    }
    // Crown nodes must sit within/near the envelope. The trunk runs below the
    // crown (ρ measured against the crown ellipsoid is large for the bole), so
    // bound only nodes at or above the crown base, allowing a one growth-step
    // margin (a node may overstep an attractor by up to growthStep).
    const crownBottom = env.center.y - env.radii.y;
    const margin = PARAMS.growthStep / Math.min(env.radii.x, env.radii.y, env.radii.z);
    for (const n of skeleton) {
      if (n.props.position.y >= crownBottom) {
        expect(normalizedRadius(n.props.position, env)).toBeLessThanOrEqual(1 + margin + 1e-6);
      }
    }
  });

  it('emits a coherent MTG decomposition the LOD export can walk', () => {
    const { env, attractors } = setup(3, 300);
    const tree = growSkeleton(env, attractors, trunkBaseToCrown(env), PARAMS, mulberry32(5));

    // Exactly one Plant root, at least one Axis, GrowthUnits, Internodes.
    expect(tree.root().scale).toBe(MtgScale.Plant);
    expect(tree.nodesAtScale(MtgScale.Axis).length).toBeGreaterThanOrEqual(1);
    expect(tree.nodesAtScale(MtgScale.GrowthUnit).length).toBeGreaterThanOrEqual(1);
    const internodes = tree.nodesAtScale(MtgScale.Internode);
    expect(internodes.length).toBeGreaterThan(0);

    // Every Internode decomposes a GrowthUnit (complex exactly one scale up).
    for (const n of internodes) {
      const complex = tree.complex(n.id);
      expect(complex).not.toBeNull();
      expect(complex!.scale).toBe(MtgScale.GrowthUnit);
    }
    // Every Axis decomposes the single Plant.
    for (const ax of tree.nodesAtScale(MtgScale.Axis)) {
      expect(tree.complex(ax.id)!.id).toBe(tree.root().id);
    }
  });

  it('marks lateral departures: number of "+" internodes equals (#axes - 1)', () => {
    const { env, attractors } = setup(3, 300);
    const tree = growSkeleton(env, attractors, trunkBaseToCrown(env), PARAMS, mulberry32(5));
    const skeleton = collectSkeletonNodes(tree);

    const plusCount = skeleton.filter((n) => n.edgeType === '+').length;
    const axisCount = tree.nodesAtScale(MtgScale.Axis).length;
    // Each lateral axis past the trunk is introduced by exactly one '+' internode.
    expect(plusCount).toBe(axisCount - 1);
  });
});

describe('growSkeleton — paper growth rule (faithful to Runions 2007)', () => {
  it('a node steps toward the normalized sum of UNIT directions by exactly growthStep', () => {
    // Minimal, fully controlled scene: a single seed node near three attractors,
    // far enough that the trunk seeding completes after one step, so we can read
    // the very first colonization growth move. We assert the step LENGTH equals
    // growthStep (the paper adds a segment of fixed length D), which holds for
    // the normalized-sum rule regardless of how many attractors pull.
    const env: CrownEnvelope = {
      shape: 'ellipsoid',
      center: { x: 0, y: 2, z: 0 },
      radii: { x: 3, y: 2, z: 3 },
    };
    const attractors: Vec3[] = [
      { x: 0, y: 2.5, z: 0 },
      { x: 0.5, y: 2.5, z: 0 },
      { x: -0.5, y: 2.5, z: 0 },
    ];
    const params: SpaceColonizationParams = {
      influenceRadius: 5,
      killDistance: 0.05,
      growthStep: 0.3,
      maxIterations: 50,
    };
    const tree = growSkeleton(env, attractors, env.center.y, params, mulberry32(1));
    const skeleton = collectSkeletonNodes(tree);

    // Every internode segment (child relative to its parent) must have length ==
    // growthStep (the paper adds a fixed-length segment each growth step).
    const byId = new Map<number, SkeletonNode>();
    for (const n of skeleton) byId.set(n.id, n);
    let checked = 0;
    for (const n of skeleton) {
      if (n.parentId === null) continue;
      const parent = byId.get(n.parentId);
      if (!parent) continue;
      const segLen = dist(n.props.position, parent.props.position);
      expect(segLen).toBeCloseTo(params.growthStep, 6);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe('growSkeleton — determinism (the non-negotiable rule)', () => {
  it('same seed + attractors + params ⇒ identical skeleton (every node position)', () => {
    const { env, attractors } = setup(42, 250);
    const t1 = growSkeleton(env, attractors, trunkBaseToCrown(env), PARAMS, mulberry32(99));
    const t2 = growSkeleton(env, attractors, trunkBaseToCrown(env), PARAMS, mulberry32(99));

    const s1 = collectSkeletonNodes(t1);
    const s2 = collectSkeletonNodes(t2);
    expect(s2.length).toBe(s1.length);
    for (let i = 0; i < s1.length; i++) {
      expect(s2[i]!.props.position.x).toBe(s1[i]!.props.position.x);
      expect(s2[i]!.props.position.y).toBe(s1[i]!.props.position.y);
      expect(s2[i]!.props.position.z).toBe(s1[i]!.props.position.z);
      expect(s2[i]!.props.branchOrder).toBe(s1[i]!.props.branchOrder);
      expect(s2[i]!.edgeType).toBe(s1[i]!.edgeType);
    }
  });

  it('different seed ⇒ generally a different skeleton (the Rng is actually used)', () => {
    // Jitter tie-breaking uses the Rng, so different seeds should diverge for a
    // cloud with ties. Compare the multiset of node positions.
    const { env, attractors } = setup(42, 250);
    const a = collectSkeletonNodes(
      growSkeleton(env, attractors, trunkBaseToCrown(env), PARAMS, mulberry32(1)),
    );
    const b = collectSkeletonNodes(
      growSkeleton(env, attractors, trunkBaseToCrown(env), PARAMS, mulberry32(2)),
    );
    const key = (ns: SkeletonNode[]): string =>
      ns
        .map((n) => `${n.props.position.x},${n.props.position.y},${n.props.position.z}`)
        .join('|');
    expect(key(a)).not.toBe(key(b));
  });
});

/** Local distance helper (avoids importing math just for the test). */
function dist(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
