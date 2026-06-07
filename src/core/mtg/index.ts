/**
 * Public surface of the MTG-like multiscale representation (T2).
 *
 * Re-exports the concrete {@link MultiscaleTree} / {@link createTree} plus the
 * traversal helpers the rest of the pipeline relies on:
 *   - {@link walkScale}: visit a whole scale parent-before-child (topological),
 *   - {@link collectSkeletonNodes}: gather the Internode-scale skeleton, typed,
 *   - {@link nodesByBranchOrder}: group the skeleton by branchOrder (the basis
 *     for the LOD partition used by geometry T6 and export T7).
 */
import { MtgScale } from '../types.js';
import type { MtgNode, MtgTree, SkeletonNode } from '../types.js';

export { MultiscaleTree, createTree } from './multiscale-tree.js';

/**
 * Walk every node at `scale` in topological order: a node always appears after
 * its intra-scale parent. Roots of the scale (no parent, or whose parent lives
 * at a coarser scale) are emitted in insertion order, and each root's subtree is
 * expanded depth-first, children in insertion order. This is the order growth
 * (T5) and meshing (T6) want when they need a node's parent to be resolved
 * first.
 */
export function walkScale(tree: MtgTree, scale: MtgScale): MtgNode[] {
  const all = tree.nodesAtScale(scale);
  const presentIds = new Set(all.map((n) => n.id));

  const ordered: MtgNode[] = [];
  const visited = new Set<number>();

  const visit = (node: MtgNode): void => {
    if (visited.has(node.id)) {
      return;
    }
    visited.add(node.id);
    ordered.push(node);
    for (const child of tree.children(node.id)) {
      visit(child);
    }
  };

  // Scale roots: nodes whose intra-scale parent is not itself part of this scale
  // (either null, or — defensively — pointing outside the scale set).
  for (const node of all) {
    if (node.parentId === null || !presentIds.has(node.parentId)) {
      visit(node);
    }
  }
  // Safety net: emit any node not reached above (cannot happen for a well-formed
  // forest, but keeps the helper total rather than silently dropping nodes).
  for (const node of all) {
    visit(node);
  }
  return ordered;
}

/**
 * All Internode-scale nodes, typed as {@link SkeletonNode}, in insertion order.
 * The skeleton lives at the Internode scale; this is the canonical accessor.
 */
export function collectSkeletonNodes(tree: MtgTree): SkeletonNode[] {
  // The frozen contract stores props as Record<string, unknown> on every node
  // but reads Internode-scale props back as the typed SkeletonNodeProps. Those
  // two prop types do not overlap directionally, so TS requires the explicit
  // `unknown` bridge; the runtime guarantee is that every Internode node was
  // inserted with SkeletonNodeProps (see DEC-030 in PROGRESS.md).
  return tree.nodesAtScale(MtgScale.Internode) as unknown as SkeletonNode[];
}

/**
 * Group the Internode-scale skeleton by `branchOrder` into a Map whose keys are
 * sorted ascending (0 = trunk/main axis outward). Within each group, nodes keep
 * insertion order. The union of all groups is exactly the skeleton, with no
 * overlap — the partition the LOD export (T7) maps onto LOD levels.
 */
export function nodesByBranchOrder(tree: MtgTree): Map<number, SkeletonNode[]> {
  const groups = new Map<number, SkeletonNode[]>();
  for (const node of collectSkeletonNodes(tree)) {
    const order = node.props.branchOrder;
    const bucket = groups.get(order);
    if (bucket === undefined) {
      groups.set(order, [node]);
    } else {
      bucket.push(node);
    }
  }
  return new Map([...groups.entries()].sort(([a], [b]) => a - b));
}
