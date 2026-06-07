# CLAUDE.md — Arbor working conventions (Étape 1)

> Source of truth for **what to build** is `AGENTS.md`. This file is the **how**:
> code conventions and the frozen module contracts. When they conflict, AGENTS.md wins.

## Code conventions (AGENTS.md §5)

- **TypeScript strict**, ESM, Node ≥ 20. No implicit `any`, no explicit `any`
  (`@typescript-eslint/no-explicit-any: error`).
- **Determinism is non-negotiable.** No unseeded randomness anywhere. Every
  stochastic function takes an `Rng` (see `src/core/math`). `Math.random` and
  `Date.now` are lint errors in `src/`. Same seed + same params ⇒ identical output.
- **Purity.** Generation logic is pure and unit-testable. Side effects (file I/O,
  reading Tallo, writing glTF) live only in `scripts/` and `src/export/`.
- **Botanical naming.** `crownRadius`, `internode`, `branchOrder`, `dbhCm` — no
  obscure abbreviations.
- **Tests:** Vitest, one `test/<module>/…test.ts` per module, covering the
  "Done quand" criteria of AGENTS.md §3. **TDD: tests are written before code.**
- **No raw dataset committed.** Only derived coefficients (`data/allometry/*.json`).
  Keep Tallo attribution (CC-BY 4.0) in every record.
- **Commits:** conventional (`feat:`, `test:`, `refactor:`…), atomic.

## Frozen contract

`src/core/types.ts` is the integration surface. **Do not change exported
interface shapes**; implement to them. Coordinate convention: right-handed,
**Y up**, trunk base at origin, tree grows toward +Y. Units: metres, except DBH
in cm at the allometry boundary.

## Module public APIs (build to these signatures)

### `src/core/math` (T1)
```ts
// vec3.ts — pure functions over Vec3
export function vec3(x: number, y: number, z: number): Vec3;
export const add, sub, scale, dot, cross, length, normalize, distance, lerp; // Vec3 ops
// rng.ts
export function mulberry32(seed: number): Rng;          // implements Rng
export function sampleInUnitSphere(rng: Rng): Vec3;      // uniform in ball
```

### `src/core/mtg` (T2)
```ts
// multiscale-tree.ts — concrete class implementing MtgTree (types.ts)
export class MultiscaleTree implements MtgTree { … }
export function createTree(): MultiscaleTree;
// Traversal helpers: walk by scale, by branch order; collect Internode nodes.
```

### `src/allometry` (T3) + `scripts/fit-allometry.ts`
```ts
// scripts/fit-allometry.ts — OFFLINE. Reads ../Tallo.csv, filters by taxon,
//   OLS power-law fits in log space, writes data/allometry/<speciesId>.json.
//   Species-level fit when n ≥ 50 (height) / n ≥ 30 with crown radius present;
//   else genus-level fallback (records level:'genus'). Excludes Tallo outliers.
// src/allometry/index.ts
export function getTargetDimensions(species: SpeciesId, ctx: GrowthContext): TargetDimensions;
export function loadAllometry(species: SpeciesId): AllometryRecord; // reads embedded JSON
```

### `src/envelope` (T4)
```ts
export function buildEnvelope(dim: TargetDimensions, species: SpeciesId): CrownEnvelope;
export function sampleAttractionPoints(env: CrownEnvelope, count: number, rng: Rng): Vec3[];
// Poisson-disk OR seeded uniform-rejection sampling inside the ellipsoid.
```

### `src/growth` (T5) — Space Colonization, Runions/Lane/Prusinkiewicz 2007
```ts
export interface SpaceColonizationParams {
  influenceRadius: number;  // di: attractor influences a node within this range
  killDistance: number;     // dk: attractor removed when a node is within this range
  growthStep: number;       // D: segment length added per growth step
  maxIterations: number;
}
export function growSkeleton(
  env: CrownEnvelope, attractors: Vec3[], trunkBaseToCrown: number,
  params: SpaceColonizationParams, rng: Rng,
): MtgTree;   // skeleton written into the MTG (Internode scale), branchOrder set
```

### `src/geometry` (T6) — pipe model (Shinozaki), taper, curvature, leaves, meshing
```ts
export function assignPipeModelRadii(tree: MtgTree, targetDbhCm: number): void; // mutates radiusM
export function buildTreeMesh(tree: MtgTree, rng: Rng): TreeMesh; // cylinders + leaf quads, per-LOD
export function measureGeneratedDbhCm(tree: MtgTree): number;     // diameter at 1.3 m
// Pipe model: cross-section area additive (Shinozaki exponent 2):
//   area(node) = sum(area(children)) ; terminal leaf-bearing nodes get a unit area.
//   Global scale chosen so diameter at BREAST_HEIGHT_M equals targetDbhCm.
```

### `src/export` (T7) — glTF 2.0 multi-LOD
```ts
export function exportGlb(mesh: TreeMesh, meta: { species: SpeciesId; seed: number }): Uint8Array;
// 3 distinct meshes/nodes (Arbor_LOD0/1/2), ALL referenced by the default scene.
// LODs are a non-overlapping partition by branch order (§2), so together they
// render the full tree with no z-fighting and the file validates cleanly.
// Deterministic bytes: fixed asset.generator, no timestamps, stable ordering.
```

### `src/index.ts` (T8) — frozen public API
```ts
export function generateTree(opts: GenerateOptions): GeneratedTree;
export function generateGlb(opts: GenerateOptions): Uint8Array;
export * from './core/types.js';
```

## Quality gate (run at every phase boundary)
```
npm run typecheck   # zero errors
npm run lint        # zero errors
npm test            # all pass, including the cross-cutting determinism test
```

## Determinism rule for serialization
glTF `asset.generator` is a fixed string; **no timestamps**. Stable ordering
everywhere. The determinism test asserts two runs with the same seed produce
byte-identical `.glb`.
