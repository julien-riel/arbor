/**
 * MTG-like multiscale tree (Godin & Caraglio 1998) for Arbor (T2).
 *
 * Four scales, coarse→fine: Plant → Axis → GrowthUnit → Internode. Two kinds of
 * relation:
 *   - **intra-scale** parent→child, typed by {@link MtgEdgeType}: '<' chains the
 *     SAME axis (successor), '+' departs a new lateral child (branch);
 *   - **inter-scale** decomposition: a coarse node is *composed of* finer nodes
 *     exactly one scale below it (`complexId` points coarser; `components` looks
 *     finer).
 *
 * The class enforces the structural and botanical invariants of an MTG so that
 * downstream stages (growth T5 writes the skeleton, geometry T6 reads it, export
 * T7 walks it by branch order) can trust the graph. Ids are stable, contiguous,
 * strictly increasing integers assigned in insertion order — there is no hidden
 * randomness, so the same sequence of calls always yields the same graph.
 */
import { MtgScale } from '../types.js';
import type { MtgEdgeType, MtgNode, MtgTree } from '../types.js';

/** The coarsest scale; its single instance is the tree root (the Plant). */
const COARSEST_SCALE: MtgScale = MtgScale.Plant;

/** Internal, mutable record backing a public {@link MtgNode}. */
interface MutableNode extends MtgNode {
  parentId: number | null;
  edgeType: MtgEdgeType | null;
  complexId: number | null;
  props: Record<string, unknown>;
}

export class MultiscaleTree implements MtgTree {
  /** id → node, in insertion order (Map preserves it). */
  private readonly nodes = new Map<number, MutableNode>();
  /** scale → ids at that scale, in insertion order. */
  private readonly byScale = new Map<MtgScale, number[]>();
  /** intra-scale parent id → child ids, in insertion order. */
  private readonly childIds = new Map<number, number[]>();
  /** inter-scale complex id → component (finer) ids, in insertion order. */
  private readonly componentIds = new Map<number, number[]>();
  /** Next id to hand out. Monotonic; ids are never reused. */
  private nextId = 1;
  /** Cached id of the Plant-scale root, if one has been added. */
  private rootId: number | null = null;

  addNode(
    scale: MtgScale,
    opts: {
      parentId?: number | null;
      edgeType?: MtgEdgeType | null;
      complexId?: number | null;
      props?: Record<string, unknown>;
    },
  ): number {
    const parentId = opts.parentId ?? null;
    const edgeType = opts.edgeType ?? null;
    const complexId = opts.complexId ?? null;
    const props = opts.props ?? {};

    this.validateInsertion(scale, parentId, edgeType, complexId);

    const id = this.nextId++;
    const node: MutableNode = { id, scale, parentId, edgeType, complexId, props };
    this.nodes.set(id, node);

    this.push(this.byScale, scale, id);
    if (parentId !== null) {
      this.push(this.childIds, parentId, id);
    }
    if (complexId !== null) {
      this.push(this.componentIds, complexId, id);
    }
    if (scale === COARSEST_SCALE) {
      // The first Plant becomes the canonical root; further Plants are rejected
      // by validateInsertion below, so this only ever fires once.
      this.rootId = id;
    }
    return id;
  }

  node(id: number): MtgNode {
    const found = this.nodes.get(id);
    if (found === undefined) {
      throw new Error(`MultiscaleTree: no node with id ${id}`);
    }
    return found;
  }

  nodesAtScale(scale: MtgScale): MtgNode[] {
    return (this.byScale.get(scale) ?? []).map((id) => this.node(id));
  }

  children(id: number): MtgNode[] {
    this.assertExists(id);
    return (this.childIds.get(id) ?? []).map((childId) => this.node(childId));
  }

  parent(id: number): MtgNode | null {
    const parentId = this.node(id).parentId;
    return parentId === null ? null : this.node(parentId);
  }

  components(id: number): MtgNode[] {
    this.assertExists(id);
    return (this.componentIds.get(id) ?? []).map((componentId) => this.node(componentId));
  }

  complex(id: number): MtgNode | null {
    const complexId = this.node(id).complexId;
    return complexId === null ? null : this.node(complexId);
  }

  root(): MtgNode {
    if (this.rootId === null) {
      throw new Error('MultiscaleTree: no root — add a Plant-scale node first');
    }
    return this.node(this.rootId);
  }

  size(): number {
    return this.nodes.size;
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private validateInsertion(
    scale: MtgScale,
    parentId: number | null,
    edgeType: MtgEdgeType | null,
    complexId: number | null,
  ): void {
    if (scale === COARSEST_SCALE) {
      if (this.rootId !== null) {
        throw new Error('MultiscaleTree: a Plant root already exists (only one allowed)');
      }
      if (parentId !== null || complexId !== null) {
        throw new Error('MultiscaleTree: the Plant root cannot have a parent or a complex');
      }
      if (edgeType !== null) {
        throw new Error('MultiscaleTree: the Plant root cannot carry an edge type');
      }
      return;
    }

    // Inter-scale decomposition: every non-Plant node must decompose exactly one
    // node one scale coarser.
    if (complexId === null) {
      throw new Error(
        `MultiscaleTree: a ${MtgScale[scale]} node must decompose a coarser node (complexId required)`,
      );
    }
    const complexNode = this.nodes.get(complexId);
    if (complexNode === undefined) {
      throw new Error(`MultiscaleTree: unknown complexId ${complexId}`);
    }
    if (complexNode.scale !== scale - 1) {
      throw new Error(
        `MultiscaleTree: complex of a ${MtgScale[scale]} must be a ${MtgScale[scale - 1]}, ` +
          `got a ${MtgScale[complexNode.scale]}`,
      );
    }

    // Intra-scale parent/edge consistency.
    if (parentId === null) {
      if (edgeType !== null) {
        throw new Error(
          'MultiscaleTree: an edgeType requires an intra-scale parent (orphan edge rejected)',
        );
      }
      return;
    }

    const parentNode = this.nodes.get(parentId);
    if (parentNode === undefined) {
      throw new Error(`MultiscaleTree: unknown parentId ${parentId}`);
    }
    if (parentNode.scale !== scale) {
      throw new Error(
        `MultiscaleTree: intra-scale parent must share the scale (${MtgScale[scale]}), ` +
          `parent is a ${MtgScale[parentNode.scale]}`,
      );
    }
    if (edgeType === null) {
      throw new Error(
        'MultiscaleTree: a child with an intra-scale parent must declare an edgeType',
      );
    }
    // Botanical invariant: at most one '<' successor per parent (an axis does
    // not fork into two successors; extra children are '+' lateral branches).
    if (edgeType === '<' && this.hasSuccessor(parentId)) {
      throw new Error(
        `MultiscaleTree: node ${parentId} already has a '<' successor (only one allowed)`,
      );
    }
  }

  private hasSuccessor(parentId: number): boolean {
    const children = this.childIds.get(parentId);
    if (children === undefined) {
      return false;
    }
    return children.some((childId) => this.node(childId).edgeType === '<');
  }

  private assertExists(id: number): void {
    if (!this.nodes.has(id)) {
      throw new Error(`MultiscaleTree: no node with id ${id}`);
    }
  }

  private push<K>(map: Map<K, number[]>, key: K, value: number): void {
    const list = map.get(key);
    if (list === undefined) {
      map.set(key, [value]);
    } else {
      list.push(value);
    }
  }
}

/** Construct an empty multiscale tree. */
export function createTree(): MultiscaleTree {
  return new MultiscaleTree();
}
