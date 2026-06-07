/**
 * Arbor — frozen cross-module type contract (Étape 1).
 *
 * This file is the integration surface between modules. Every module implements
 * functions whose signatures consume/produce these types. DO NOT change the
 * shape of an exported interface without updating every consumer — these are the
 * contracts that let the modules be built independently and still compose.
 *
 * Coordinate convention: right-handed, **Y up** (glTF convention). The trunk
 * base sits at the origin (0,0,0) and the tree grows toward +Y.
 *
 * Units: heights/lengths in metres (m); stem/branch diameters quoted in cm only
 * at the allometry boundary (DBH), everywhere else radii are in metres.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Math (T1)
// ─────────────────────────────────────────────────────────────────────────────

/** Immutable 3-component vector. Y is up. */
export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Deterministic, seeded random number generator. Every stochastic function in
 * Arbor takes an Rng; there is no other source of randomness. Implementations
 * must be pure functions of their seed (Mulberry32 / PCG style).
 */
export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform float in [min, max). */
  range(min: number, max: number): number;
  /** Uniform integer in [0, maxExclusive). */
  int(maxExclusive: number): number;
  /**
   * A new, independent deterministic sub-stream. Forking lets each pipeline
   * stage own a private stream so that adding/removing draws in one stage does
   * not shift the numbers seen by another stage (stable determinism).
   */
  fork(): Rng;
}

// ─────────────────────────────────────────────────────────────────────────────
// Species & growth context (input to the pipeline)
// ─────────────────────────────────────────────────────────────────────────────

/** The 3 temperate-hardwood MVP species for Étape 1. */
export type SpeciesId = 'acer_saccharum' | 'acer_saccharinum' | 'tilia_americana';

/** Maturity level → maps to a DBH percentile of the fitted Tallo distribution. */
export type Maturity = 'young' | 'mature' | 'old';

/**
 * The "what": species + context. The allometry module turns this into
 * TargetDimensions. Étape 1 is temperate-biome only.
 */
export interface GrowthContext {
  /** Maturity level; maps to a DBH percentile (young≈p10, mature≈p50–p90, old≈p90+). */
  maturity?: Maturity;
  /** Explicit target DBH in cm. If provided, overrides `maturity`. */
  targetDbhCm?: number;
  /** Biome label. Only 'temperate' is supported in Étape 1. */
  biome?: 'temperate';
}

// ─────────────────────────────────────────────────────────────────────────────
// Allometry (T3)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A power law y = a · x^b fitted by OLS in log-log space, with goodness stats.
 * Derived offline from REAL Tallo data — never hand-authored coefficients.
 */
export interface PowerLawFit {
  /** Multiplicative coefficient. */
  a: number;
  /** Exponent. */
  b: number;
  /** Residual standard deviation in natural-log space. */
  sigmaLog: number;
  /** Coefficient of determination in log-log space, [0,1]. */
  r2: number;
  /** Number of observations the fit was computed from. */
  n: number;
}

/** Five-number summary of a DBH distribution (cm), for maturity→DBH mapping. */
export interface DbhDistribution {
  min: number;
  p10: number;
  p50: number;
  p90: number;
  max: number;
}

/**
 * One embedded allometry record (the only Tallo-derived data shipped at
 * runtime — coefficients, not rows). Persisted as data/allometry/<id>.json.
 */
export interface AllometryRecord {
  /** Binomial, e.g. "Acer saccharum". */
  taxon: string;
  speciesId: SpeciesId;
  /** Whether the fit is species-level or fell back to genus-level (sparse data). */
  level: 'species' | 'genus';
  /** height_m = a · dbh_cm^b */
  heightFromDbh: PowerLawFit;
  /** crown_radius_m = a · dbh_cm^b */
  crownRadiusFromDbh: PowerLawFit;
  /** DBH distribution used for maturity→percentile mapping. */
  dbh: DbhDistribution;
  /** Attribution string (Tallo, Jucker et al. 2022). */
  source: string;
  /** Data license. Must remain "CC-BY 4.0". */
  license: string;
}

/**
 * The "what", resolved: target external dimensions for a tree. Produced by the
 * allometry module, consumed by envelope (T4) and geometry (T6, DBH target).
 */
export interface TargetDimensions {
  /** Total tree height, m. */
  heightM: number;
  /** Diameter at breast height (1.3 m), cm. */
  dbhCm: number;
  /** Crown (horizontal) radius, m. */
  crownRadiusM: number;
  /** Height from ground to the base of the crown (clear bole), m. */
  trunkHeightM: number;
}

/** Standard measurement height for DBH, in metres. */
export const BREAST_HEIGHT_M = 1.3;

// ─────────────────────────────────────────────────────────────────────────────
// Crown envelope + attraction points (T4)
// ─────────────────────────────────────────────────────────────────────────────

export type CrownShape = 'ellipsoid' | 'spheroid';

/**
 * Parametric crown envelope. The attraction points for Space Colonization are
 * sampled inside this volume.
 */
export interface CrownEnvelope {
  shape: CrownShape;
  /** Centre of the crown volume in world space (Y up). */
  center: Vec3;
  /** Semi-axes (x,z = horizontal crown radius; y = vertical half-extent), m. */
  radii: Vec3;
}

// ─────────────────────────────────────────────────────────────────────────────
// MTG-like multiscale representation (T2) — skeleton lives here
// ─────────────────────────────────────────────────────────────────────────────

/**
 * MTG scales (Godin & Caraglio 1998), coarse→fine. Inter-scale links are
 * "decomposition" (a coarse node is composed of finer nodes). Intra-scale links
 * are parent→child with an edge type.
 */
export enum MtgScale {
  Plant = 1,
  Axis = 2,
  GrowthUnit = 3,
  Internode = 4,
}

/**
 * Intra-scale edge type (MTG notation): '<' = successor (same axis continues),
 * '+' = branch (a new child axis departs).
 */
export type MtgEdgeType = '<' | '+';

/** Properties carried by Internode-scale nodes once the skeleton is grown. */
export interface SkeletonNodeProps {
  /** Position of the node (distal end of the internode), world space (Y up). */
  position: Vec3;
  /** Branch order: 0 = trunk/main axis, increasing outward. */
  branchOrder: number;
  /** Branch radius at this node, m. Filled by the geometry stage (pipe model). */
  radiusM?: number;
  /** True for terminal twigs that bear leaves. Set by growth/geometry. */
  isLeafBearing?: boolean;
}

/**
 * A node in the multiscale graph. `props` is open per scale; Internode-scale
 * nodes use SkeletonNodeProps.
 */
export interface MtgNode<P = Record<string, unknown>> {
  readonly id: number;
  readonly scale: MtgScale;
  /** Intra-scale parent node id, or null at a scale's root. */
  parentId: number | null;
  /** Edge type to the intra-scale parent. */
  edgeType: MtgEdgeType | null;
  /** The coarser node (scale-1) this node decomposes, or null. */
  complexId: number | null;
  props: P;
}

/**
 * Public interface of the multiscale tree (implemented by the concrete class in
 * src/core/mtg). Growth (T5) writes the skeleton here; geometry (T6) reads it;
 * export (T7) walks it by branch order to build LODs.
 */
export interface MtgTree {
  /** Create a node at a scale; returns the new node id. */
  addNode(
    scale: MtgScale,
    opts: {
      parentId?: number | null;
      edgeType?: MtgEdgeType | null;
      complexId?: number | null;
      props?: Record<string, unknown>;
    },
  ): number;
  /** Get a node by id (throws if missing). */
  node(id: number): MtgNode;
  /** All nodes at a given scale, in insertion order. */
  nodesAtScale(scale: MtgScale): MtgNode[];
  /** Intra-scale children of a node. */
  children(id: number): MtgNode[];
  /** Intra-scale parent, or null. */
  parent(id: number): MtgNode | null;
  /** Finer nodes (scale+1) that decompose this node. */
  components(id: number): MtgNode[];
  /** The coarser node (scale-1) this node belongs to, or null. */
  complex(id: number): MtgNode | null;
  /** Root node at the coarsest scale (the Plant). */
  root(): MtgNode;
  /** Total node count (all scales). */
  size(): number;
}

/** Convenience alias: an Internode-scale node carrying skeleton props. */
export type SkeletonNode = MtgNode<SkeletonNodeProps>;

// ─────────────────────────────────────────────────────────────────────────────
// Geometry & mesh (T6) and export (T7)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A triangle mesh in glTF-ready layout. positions/normals are flat xyz triples;
 * indices are triangle vertex indices. Lengths: positions.length ===
 * normals.length === 3·vertexCount; indices.length === 3·triangleCount.
 */
export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

/** LOD level index. Higher index = finer structural part (per AGENTS.md §2). */
export type LodLevel = 0 | 1 | 2;

/**
 * The tree meshes, one mesh per LOD level. Per AGENTS.md §2 the levels are a
 * **non-overlapping partition by branch order** (not cumulative):
 *   LOD0 = trunk + main axis (branch order 0),
 *   LOD1 = branches of order 1–2,
 *   LOD2 = terminal twigs (order ≥ 3) + leaf quads.
 * Their union is the complete tree with no overlapping geometry, so the export
 * can place all three as distinct, scene-referenced glTF nodes/meshes that
 * validate cleanly and render the full tree together.
 */
export interface TreeMesh {
  lods: Record<LodLevel, MeshData>;
}

/** Options for the end-to-end generator. */
export interface GenerateOptions {
  species: SpeciesId;
  context: GrowthContext;
  /** Master seed — same seed + same options ⇒ byte-identical output. */
  seed: number;
}

/** Everything the generator produces, before serialization. */
export interface GeneratedTree {
  species: SpeciesId;
  seed: number;
  dimensions: TargetDimensions;
  envelope: CrownEnvelope;
  /** Number of attraction points used by Space Colonization. */
  attractionPointCount: number;
  tree: MtgTree;
  mesh: TreeMesh;
}
