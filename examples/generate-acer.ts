/**
 * End-to-end example (T8): generate a MATURE TEMPERATE *Acer saccharum* (sugar
 * maple) from species + context alone, with a fixed seed, and write the result
 * as a binary glTF to `out/acer.glb`.
 *
 * This is the human-facing demonstration of the whole pipeline (allometry →
 * envelope → Space Colonization → pipe model → meshing → glTF), and the artifact
 * a reviewer opens in a glTF viewer at the single end-of-run checkpoint
 * (AGENTS.md §4.5).
 *
 * Run: `npm run example` (or `npx tsx examples/generate-acer.ts`).
 *
 * I/O lives here (examples/), never in src/ (AGENTS.md §5 purity rule); this file
 * is allowed to use the filesystem and console. The generation itself is fully
 * deterministic — re-running with the same FIXED_SEED reproduces the same GLB.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { generateTree, generateGlb, measureGeneratedDbhCm, MtgScale } from '../src/index.js';
import type { GenerateOptions, Vec3 } from '../src/index.js';

/** Fixed seed → reproducible artifact (the whole point of a seeded generator). */
const FIXED_SEED = 20260607;

/** A mature temperate sugar maple from species + context only (no hand-tuning). */
const OPTS: GenerateOptions = {
  species: 'acer_saccharum',
  context: { maturity: 'mature', biome: 'temperate' },
  seed: FIXED_SEED,
};

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(HERE, '../out');
const OUT_FILE = resolve(OUT_DIR, 'acer.glb');

function main(): void {
  // The full tree (for diagnostics) and the GLB bytes both come from the public
  // API; both are deterministic functions of OPTS, so the mesh inspected below
  // is byte-for-byte the mesh written to disk.
  const generated = generateTree(OPTS);
  const glb = generateGlb(OPTS);

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(OUT_FILE, glb);

  const { dimensions, envelope, attractionPointCount, tree, mesh } = generated;
  const nodeCount = tree.nodesAtScale(MtgScale.Internode).length;
  const triLod = [0, 1, 2].map((l) => mesh.lods[l as 0 | 1 | 2].indices.length / 3);
  const triangleCount = triLod.reduce((sum, t) => sum + t, 0);
  const generatedDbhCm = measureGeneratedDbhCm(tree);
  const dbhErrorPct = (Math.abs(generatedDbhCm - dimensions.dbhCm) / dimensions.dbhCm) * 100;

  console.log('Arbor — generate-acer (Acer saccharum, mature, temperate)');
  console.log(`  seed                : ${FIXED_SEED}`);
  console.log('  dimensions (target) :');
  console.log(`    height            : ${dimensions.heightM.toFixed(2)} m`);
  console.log(`    DBH               : ${dimensions.dbhCm.toFixed(2)} cm`);
  console.log(`    crown radius      : ${dimensions.crownRadiusM.toFixed(2)} m`);
  console.log(`    clear bole        : ${dimensions.trunkHeightM.toFixed(2)} m`);
  console.log(`  crown envelope      : ${envelope.shape}, radii (${fmtVec(envelope.radii)}) m`);
  console.log(`  attraction points   : ${attractionPointCount}`);
  console.log('  DBH coherence       :');
  console.log(`    target DBH        : ${dimensions.dbhCm.toFixed(2)} cm`);
  console.log(`    generated DBH     : ${generatedDbhCm.toFixed(2)} cm`);
  console.log(`    relative error    : ${dbhErrorPct.toFixed(2)} %`);
  console.log(`  skeleton nodes      : ${nodeCount}`);
  console.log(`  triangles (LOD0/1/2): ${triLod.join('/')} = ${triangleCount} total`);
  console.log(`  GLB file            : ${OUT_FILE}`);
  console.log(`  GLB size            : ${glb.byteLength} bytes`);
}

/** Format a Vec3 as "x, y, z" with two decimals. */
function fmtVec(v: Vec3): string {
  return `${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}`;
}

main();
