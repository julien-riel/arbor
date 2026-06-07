/**
 * src/allometry — runtime allometry (T3).
 *
 * Loads the Tallo-derived coefficient tables (committed under data/allometry/,
 * OUTSIDE src/) and turns a species + growth context into target external
 * dimensions. Only the derived coefficients ship at runtime — never raw Tallo
 * rows (AGENTS.md §3 data guard-rail).
 *
 * The "what": allometry + species set the target dimensions. Space Colonization
 * + geometry (the "how") build the mesh elsewhere.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import type {
  AllometryRecord,
  GrowthContext,
  Maturity,
  SpeciesId,
  TargetDimensions,
} from '../core/types.js';

const HERE = dirname(fileURLToPath(import.meta.url));
// data/allometry lives at the repo root, two levels up from src/allometry.
const ALLOMETRY_DIR = resolve(HERE, '../../data/allometry');

/**
 * Clear-bole fraction of total height for an open-grown temperate hardwood
 * (DEC-013). Trunk height = base of crown = CLEAR_BOLE_FRACTION · height. Open-
 * grown maples/lindens carry a comparatively short clear bole; 0.45 places the
 * crown base below mid-height, consistent with their broad rounded crowns.
 */
const CLEAR_BOLE_FRACTION = 0.45;

const VALID_SPECIES: readonly SpeciesId[] = [
  'acer_saccharum',
  'acer_saccharinum',
  'tilia_americana',
];

/** In-process cache: the JSON is immutable and small. */
const cache = new Map<SpeciesId, AllometryRecord>();

/**
 * Read the embedded allometry coefficients for a species, synchronously, via
 * fs.readFileSync + JSON.parse (no JSON import-attributes, to avoid runner
 * friction). Throws on an unknown species or a malformed record.
 */
export function loadAllometry(species: SpeciesId): AllometryRecord {
  const cached = cache.get(species);
  if (cached) return cached;
  if (!VALID_SPECIES.includes(species)) {
    throw new Error(`Unknown species id: ${String(species)}`);
  }
  const path = resolve(ALLOMETRY_DIR, `${species}.json`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (cause) {
    throw new Error(`Failed to load allometry record for ${species} at ${path}`, { cause });
  }
  const record = parsed as AllometryRecord;
  if (record.speciesId !== species) {
    throw new Error(
      `Allometry record speciesId mismatch: expected ${species}, got ${String(record.speciesId)}`,
    );
  }
  cache.set(species, record);
  return record;
}

/**
 * Map a maturity level to a target DBH (cm) using the fitted Tallo DBH
 * distribution (DEC-011). Tallo carries no age, so maturity is a percentile of
 * the observed DBH spread:
 *   young  → p10
 *   mature → p90   (default)
 *   old    → midpoint of [p90, max]  (the upper "p90/max" region)
 */
function maturityToDbhCm(maturity: Maturity, record: AllometryRecord): number {
  const { p10, p90, max } = record.dbh;
  switch (maturity) {
    case 'young':
      return p10;
    case 'old':
      return (p90 + max) / 2;
    case 'mature':
      return p90;
  }
}

/**
 * Resolve target external dimensions for a species in a given growth context.
 *
 * Target DBH = ctx.targetDbhCm when provided (overrides maturity), else the
 * maturity→percentile mapping (default maturity = "mature" → p90). Then:
 *   heightM      = a_h · dbh^b_h
 *   crownRadiusM = a_c · dbh^b_c
 *   trunkHeightM = CLEAR_BOLE_FRACTION · heightM
 *
 * Units: heightM / crownRadiusM / trunkHeightM in metres; dbhCm in cm.
 */
export function getTargetDimensions(species: SpeciesId, ctx: GrowthContext): TargetDimensions {
  const record = loadAllometry(species);

  const dbhCm =
    ctx.targetDbhCm !== undefined
      ? ctx.targetDbhCm
      : maturityToDbhCm(ctx.maturity ?? 'mature', record);

  const { heightFromDbh, crownRadiusFromDbh } = record;
  const heightM = heightFromDbh.a * Math.pow(dbhCm, heightFromDbh.b);
  const crownRadiusM = crownRadiusFromDbh.a * Math.pow(dbhCm, crownRadiusFromDbh.b);
  const trunkHeightM = CLEAR_BOLE_FRACTION * heightM;

  return { heightM, dbhCm, crownRadiusM, trunkHeightM };
}
