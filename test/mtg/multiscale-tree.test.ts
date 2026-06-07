import { describe, it, expect } from 'vitest';
import { MtgScale, type MtgEdgeType, type SkeletonNodeProps } from '../../src/core/types.js';
import {
  MultiscaleTree,
  createTree,
  walkScale,
  collectSkeletonNodes,
  nodesByBranchOrder,
} from '../../src/core/mtg/index.js';

/**
 * Build a small MTG by hand, exactly as the T2 "Done quand" requires:
 *
 *   Plant (root)
 *    ├─ decomposes into Axis A0  (main trunk axis, branchOrder 0)
 *    │    └─ decomposes into GrowthUnit GU0, GrowthUnit GU1
 *    │         GU0 decomposes into Internodes I0 (<) I1 (<) I2
 *    │         GU1 decomposes into Internode  I3 (<)
 *    │    a SIDE branch departs at I1 with a '+' edge: Axis A1 (order 1)
 *    │         A1 decomposes into GrowthUnit GU2
 *    │              GU2 decomposes into Internodes I4 (<) I5
 *
 * Intra-scale '<' chains the same axis; the order-1 Axis decomposes from the
 * Plant as a second Axis (a '+' branch at the Axis scale) and its first
 * Internode carries a '+' edge to mark the lateral departure.
 */
function buildHandTree(): {
  tree: MultiscaleTree;
  ids: {
    plant: number;
    axis0: number;
    axis1: number;
    gu0: number;
    gu1: number;
    gu2: number;
    internodes: number[]; // I0..I5
  };
} {
  const tree = createTree();

  // ── Plant scale (root) ───────────────────────────────────────────────────
  const plant = tree.addNode(MtgScale.Plant, {});

  // ── Axis scale ─────────────────────────────────────────────────────────
  // Main trunk axis (order 0) decomposes the Plant.
  const axis0 = tree.addNode(MtgScale.Axis, { complexId: plant });
  // Lateral axis (order 1): a second Axis, child of axis0 with a '+' branch
  // edge intra-scale, also decomposing the Plant (order+1).
  const axis1 = tree.addNode(MtgScale.Axis, {
    complexId: plant,
    parentId: axis0,
    edgeType: '+',
  });

  // ── GrowthUnit scale ─────────────────────────────────────────────────────
  const gu0 = tree.addNode(MtgScale.GrowthUnit, { complexId: axis0 });
  const gu1 = tree.addNode(MtgScale.GrowthUnit, {
    complexId: axis0,
    parentId: gu0,
    edgeType: '<',
  });
  const gu2 = tree.addNode(MtgScale.GrowthUnit, { complexId: axis1 });

  // ── Internode scale ───────────────────────────────────────────────────────
  // addNode's frozen `props` param is Record<string, unknown>; an interface type
  // (no index signature) is not assignable to it, so we declare the helper's
  // return as Record<string, unknown> while `satisfies SkeletonNodeProps` keeps
  // the shape honest (see DEC-030).
  const props = (branchOrder: number, y: number): Record<string, unknown> =>
    ({
      position: { x: 0, y, z: 0 },
      branchOrder,
    }) satisfies SkeletonNodeProps;

  // Trunk axis internodes (order 0), '<' successor chain.
  const i0 = tree.addNode(MtgScale.Internode, { complexId: gu0, props: props(0, 0) });
  const i1 = tree.addNode(MtgScale.Internode, {
    complexId: gu0,
    parentId: i0,
    edgeType: '<',
    props: props(0, 1),
  });
  const i2 = tree.addNode(MtgScale.Internode, {
    complexId: gu0,
    parentId: i1,
    edgeType: '<',
    props: props(0, 2),
  });
  // GU1 continues the SAME trunk axis: '<' from i2.
  const i3 = tree.addNode(MtgScale.Internode, {
    complexId: gu1,
    parentId: i2,
    edgeType: '<',
    props: props(0, 3),
  });

  // Lateral branch internodes (order 1). First one departs from i1 with '+'.
  const i4 = tree.addNode(MtgScale.Internode, {
    complexId: gu2,
    parentId: i1,
    edgeType: '+',
    props: props(1, 1.5),
  });
  const i5 = tree.addNode(MtgScale.Internode, {
    complexId: gu2,
    parentId: i4,
    edgeType: '<',
    props: props(1, 2.5),
  });

  return {
    tree,
    ids: {
      plant,
      axis0,
      axis1,
      gu0,
      gu1,
      gu2,
      internodes: [i0, i1, i2, i3, i4, i5],
    },
  };
}

describe('MultiscaleTree — construction & identity', () => {
  it('createTree returns a MultiscaleTree instance', () => {
    expect(createTree()).toBeInstanceOf(MultiscaleTree);
  });

  it('assigns stable, strictly increasing integer ids in insertion order', () => {
    const tree = createTree();
    const a = tree.addNode(MtgScale.Plant, {});
    const b = tree.addNode(MtgScale.Axis, { complexId: a });
    const c = tree.addNode(MtgScale.Axis, { complexId: a });
    expect(Number.isInteger(a)).toBe(true);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    // ids stay attached to the same node after more insertions.
    tree.addNode(MtgScale.GrowthUnit, { complexId: b });
    expect(tree.node(a).id).toBe(a);
    expect(tree.node(b).id).toBe(b);
  });

  it('node() throws on a missing id', () => {
    const tree = createTree();
    expect(() => tree.node(999)).toThrow();
  });
});

describe('MultiscaleTree — nodesAtScale counts (Done quand)', () => {
  it('reports the hand-built counts per scale, in insertion order', () => {
    const { tree } = buildHandTree();
    expect(tree.nodesAtScale(MtgScale.Plant)).toHaveLength(1);
    expect(tree.nodesAtScale(MtgScale.Axis)).toHaveLength(2);
    expect(tree.nodesAtScale(MtgScale.GrowthUnit)).toHaveLength(3);
    expect(tree.nodesAtScale(MtgScale.Internode)).toHaveLength(6);
  });

  it('returns nodesAtScale in insertion order', () => {
    const { tree, ids } = buildHandTree();
    const internodeIds = tree.nodesAtScale(MtgScale.Internode).map((n) => n.id);
    expect(internodeIds).toEqual(ids.internodes);
  });

  it('size() equals the total over all scales', () => {
    const { tree } = buildHandTree();
    // 1 Plant + 2 Axis + 3 GrowthUnit + 6 Internode = 12
    expect(tree.size()).toBe(12);
    const sumOverScales = [
      MtgScale.Plant,
      MtgScale.Axis,
      MtgScale.GrowthUnit,
      MtgScale.Internode,
    ].reduce((acc, s) => acc + tree.nodesAtScale(s).length, 0);
    expect(tree.size()).toBe(sumOverScales);
  });
});

describe('MultiscaleTree — root() is the Plant', () => {
  it('root() returns the Plant-scale node', () => {
    const { tree, ids } = buildHandTree();
    const root = tree.root();
    expect(root.id).toBe(ids.plant);
    expect(root.scale).toBe(MtgScale.Plant);
    expect(root.parentId).toBeNull();
    expect(root.complexId).toBeNull();
  });

  it('root() throws when no Plant has been added', () => {
    const tree = createTree();
    expect(() => tree.root()).toThrow();
  });
});

describe('MultiscaleTree — intra-scale parent/children correctness (Done quand)', () => {
  it('parent() returns the intra-scale parent or null', () => {
    const { tree, ids } = buildHandTree();
    const [i0, i1, i2] = ids.internodes;
    expect(tree.parent(i0)).toBeNull(); // first internode of the trunk
    expect(tree.parent(i1)?.id).toBe(i0);
    expect(tree.parent(i2)?.id).toBe(i1);
    expect(tree.parent(ids.axis1)?.id).toBe(ids.axis0);
  });

  it('children() returns intra-scale children in insertion order', () => {
    const { tree, ids } = buildHandTree();
    const [i0, i1, i2, i3, i4] = ids.internodes;
    // i1 has TWO intra-scale children: i2 ('<' successor) and i4 ('+' branch).
    const childIds = tree.children(i1).map((n) => n.id);
    expect(childIds).toEqual([i2, i4]);
    // i0 has exactly one child (i1); leaves have none.
    expect(tree.children(i0).map((n) => n.id)).toEqual([i1]);
    expect(tree.children(i3)).toEqual([]);
    expect(tree.children(i4).map((n) => n.id)).toEqual([ids.internodes[5]]);
  });

  it('parent/children are mutually consistent across every scale', () => {
    const { tree } = buildHandTree();
    for (const scale of [MtgScale.Axis, MtgScale.GrowthUnit, MtgScale.Internode]) {
      for (const n of tree.nodesAtScale(scale)) {
        for (const child of tree.children(n.id)) {
          expect(tree.parent(child.id)?.id).toBe(n.id);
          // an intra-scale child shares its parent's scale.
          expect(child.scale).toBe(n.scale);
        }
        const p = tree.parent(n.id);
        if (p !== null) {
          expect(tree.children(p.id).map((c) => c.id)).toContain(n.id);
        }
      }
    }
  });
});

describe('MultiscaleTree — inter-scale components/complex round-trip (Done quand)', () => {
  it('complex() returns the coarser (scale-1) node', () => {
    const { tree, ids } = buildHandTree();
    expect(tree.complex(ids.axis0)?.id).toBe(ids.plant);
    expect(tree.complex(ids.gu0)?.id).toBe(ids.axis0);
    expect(tree.complex(ids.internodes[0])?.id).toBe(ids.gu0);
    expect(tree.complex(ids.plant)).toBeNull();
  });

  it('components() returns the finer (scale+1) nodes that decompose a node', () => {
    const { tree, ids } = buildHandTree();
    // The Plant decomposes into both axes.
    expect(
      tree
        .components(ids.plant)
        .map((n) => n.id)
        .sort(),
    ).toEqual([ids.axis0, ids.axis1].sort());
    // axis0 decomposes into gu0, gu1.
    expect(tree.components(ids.axis0).map((n) => n.id)).toEqual([ids.gu0, ids.gu1]);
    // gu0 decomposes into i0, i1, i2.
    expect(tree.components(ids.gu0).map((n) => n.id)).toEqual(ids.internodes.slice(0, 3));
    // An Internode has no finer scale → no components.
    expect(tree.components(ids.internodes[0])).toEqual([]);
  });

  it('round-trips: components(complex(x)) contains x at every decomposed node', () => {
    const { tree } = buildHandTree();
    for (const scale of [MtgScale.Axis, MtgScale.GrowthUnit, MtgScale.Internode]) {
      for (const n of tree.nodesAtScale(scale)) {
        const complex = tree.complex(n.id);
        expect(complex).not.toBeNull();
        const siblingIds = tree.components(complex!.id).map((c) => c.id);
        expect(siblingIds).toContain(n.id);
      }
    }
  });

  it('round-trips the other way: complex(c) === x for every component c of x', () => {
    const { tree } = buildHandTree();
    for (const scale of [MtgScale.Plant, MtgScale.Axis, MtgScale.GrowthUnit]) {
      for (const n of tree.nodesAtScale(scale)) {
        for (const comp of tree.components(n.id)) {
          expect(tree.complex(comp.id)?.id).toBe(n.id);
          // a component is exactly one scale finer.
          expect(comp.scale).toBe(n.scale + 1);
        }
      }
    }
  });
});

describe('MultiscaleTree — edgeType integrity (scientific invariant)', () => {
  it('records the edge type that was supplied', () => {
    const { tree, ids } = buildHandTree();
    const [i0, i1, i2] = ids.internodes;
    expect(tree.node(i0).edgeType).toBeNull(); // axis root has no intra-scale parent
    expect(tree.node(i1).edgeType).toBe<MtgEdgeType>('<'); // successor
    expect(tree.node(i2).edgeType).toBe<MtgEdgeType>('<');
    expect(tree.node(ids.internodes[4]).edgeType).toBe<MtgEdgeType>('+'); // lateral departure
    expect(tree.node(ids.axis1).edgeType).toBe<MtgEdgeType>('+'); // branch axis
  });

  it('a node WITH an intra-scale parent always has a non-null edgeType', () => {
    const { tree } = buildHandTree();
    for (const n of tree.nodesAtScale(MtgScale.Internode)) {
      if (n.parentId !== null) {
        expect(n.edgeType).not.toBeNull();
        expect(['<', '+']).toContain(n.edgeType);
      } else {
        expect(n.edgeType).toBeNull();
      }
    }
  });

  it('a node WITHOUT an intra-scale parent must not carry an edge type', () => {
    // Invariant guard: an orphan edge type is meaningless and must be rejected.
    const tree = createTree();
    const plant = tree.addNode(MtgScale.Plant, {});
    expect(() => tree.addNode(MtgScale.Axis, { complexId: plant, edgeType: '<' })).toThrow();
  });

  it('exactly one "<" successor per parent within an axis (no forking successors)', () => {
    // Botanical invariant: a node continues into AT MOST one successor; extra
    // children must be '+' branches. Adding a second '<' child must throw.
    const { tree, ids } = buildHandTree();
    const i1 = ids.internodes[1];
    // i1 already has a '<' successor (i2); a second '<' is illegal.
    expect(() =>
      tree.addNode(MtgScale.Internode, {
        complexId: ids.gu0,
        parentId: i1,
        edgeType: '<',
        props: { position: { x: 0, y: 9, z: 0 }, branchOrder: 0 },
      }),
    ).toThrow();
    // But adding another '+' branch is fine.
    expect(() =>
      tree.addNode(MtgScale.Internode, {
        complexId: ids.gu0,
        parentId: i1,
        edgeType: '+',
        props: { position: { x: 1, y: 9, z: 0 }, branchOrder: 1 },
      }),
    ).not.toThrow();
  });
});

describe('MultiscaleTree — addNode validation (structural integrity)', () => {
  it('rejects an intra-scale parent at a different scale', () => {
    const tree = createTree();
    const plant = tree.addNode(MtgScale.Plant, {});
    const axis = tree.addNode(MtgScale.Axis, { complexId: plant });
    // An Internode cannot have an Axis as its intra-scale parent.
    expect(() =>
      tree.addNode(MtgScale.Internode, {
        complexId: axis,
        parentId: axis,
        edgeType: '<',
        props: { position: { x: 0, y: 0, z: 0 }, branchOrder: 0 },
      }),
    ).toThrow();
  });

  it('rejects a complex that is not exactly one scale coarser', () => {
    const tree = createTree();
    const plant = tree.addNode(MtgScale.Plant, {});
    // A GrowthUnit (scale 3) cannot decompose the Plant (scale 1) directly.
    expect(() => tree.addNode(MtgScale.GrowthUnit, { complexId: plant })).toThrow();
  });

  it('rejects a non-Plant node created without a complex', () => {
    const tree = createTree();
    tree.addNode(MtgScale.Plant, {});
    // Every Axis/GrowthUnit/Internode must decompose some coarser node.
    expect(() => tree.addNode(MtgScale.Axis, {})).toThrow();
  });

  it('rejects a Plant created with a complex or parent', () => {
    const tree = createTree();
    const plant = tree.addNode(MtgScale.Plant, {});
    expect(() => tree.addNode(MtgScale.Plant, { complexId: plant })).toThrow();
  });

  it('rejects unknown parent / complex ids', () => {
    const tree = createTree();
    tree.addNode(MtgScale.Plant, {});
    expect(() => tree.addNode(MtgScale.Axis, { complexId: 12345 })).toThrow();
  });
});

describe('MultiscaleTree — node props are carried & typed at the Internode scale', () => {
  it('stores SkeletonNodeProps verbatim', () => {
    const { tree, ids } = buildHandTree();
    const node = collectSkeletonNodes(tree).find((n) => n.id === ids.internodes[4]);
    expect(node).toBeDefined();
    expect(node!.props.branchOrder).toBe(1);
    expect(node!.props.position).toEqual({ x: 0, y: 1.5, z: 0 });
  });
});

describe('traversal helpers (index.ts)', () => {
  it('walkScale visits every node at a scale in topological (parent-before-child) order', () => {
    const { tree, ids } = buildHandTree();
    const visited = walkScale(tree, MtgScale.Internode).map((n) => n.id);
    // every node present exactly once
    expect(visited.slice().sort()).toEqual(ids.internodes.slice().sort());
    // parents come before their children
    const indexOf = new Map(visited.map((id, idx) => [id, idx] as const));
    for (const n of tree.nodesAtScale(MtgScale.Internode)) {
      if (n.parentId !== null) {
        expect(indexOf.get(n.parentId)!).toBeLessThan(indexOf.get(n.id)!);
      }
    }
  });

  it('collectSkeletonNodes returns exactly the Internode-scale nodes, typed', () => {
    const { tree, ids } = buildHandTree();
    const skeleton = collectSkeletonNodes(tree);
    expect(skeleton.map((n) => n.id).sort()).toEqual(ids.internodes.slice().sort());
    for (const n of skeleton) {
      expect(n.scale).toBe(MtgScale.Internode);
      // typed access to skeleton props compiles and is populated.
      expect(typeof n.props.branchOrder).toBe('number');
    }
  });

  it('nodesByBranchOrder groups Internode nodes by branchOrder, ascending', () => {
    const { tree } = buildHandTree();
    const byOrder = nodesByBranchOrder(tree);
    const orders = [...byOrder.keys()];
    expect(orders).toEqual([...orders].sort((a, b) => a - b)); // ascending
    expect(byOrder.get(0)?.length).toBe(4); // i0,i1,i2,i3 are trunk (order 0)
    expect(byOrder.get(1)?.length).toBe(2); // i4,i5 are lateral (order 1)
    // union over orders == all skeleton nodes
    const total = [...byOrder.values()].reduce((acc, arr) => acc + arr.length, 0);
    expect(total).toBe(collectSkeletonNodes(tree).length);
  });
});

describe('MultiscaleTree — determinism (no hidden state)', () => {
  it('two identical hand-builds produce structurally identical trees', () => {
    const a = buildHandTree();
    const b = buildHandTree();
    const dump = (t: MultiscaleTree): string =>
      JSON.stringify(
        [MtgScale.Plant, MtgScale.Axis, MtgScale.GrowthUnit, MtgScale.Internode].flatMap((s) =>
          t.nodesAtScale(s).map((n) => ({
            id: n.id,
            scale: n.scale,
            parentId: n.parentId,
            edgeType: n.edgeType,
            complexId: n.complexId,
          })),
        ),
      );
    expect(dump(a.tree)).toBe(dump(b.tree));
  });
});
