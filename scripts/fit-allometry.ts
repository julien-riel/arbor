/**
 * scripts/fit-allometry.ts — OFFLINE allometry fitting pass (T3).
 *
 * Reads the raw Tallo dataset (./Tallo.csv at the repo root; Jucker et al. 2022,
 * CC-BY 4.0; NEVER committed — gitignored), filters per MVP species, and fits
 * power laws by ORDINARY LEAST SQUARES in log-log space:
 *
 *   ln(height_m)     = ln(a_h) + b_h * ln(dbh_cm)   => height   = a_h * dbh^b_h
 *   ln(crown_radius) = ln(a_c) + b_c * ln(dbh_cm)   => crownRad = a_c * dbh^b_c
 *
 * Only the DERIVED coefficients are written to data/allometry/<speciesId>.json
 * (the AllometryRecord contract). The raw rows never leave this script.
 *
 * I/O + console are allowed here (offline pass); see eslint.config.js override.
 *
 * Run:  npm run fit-allometry
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import type {
  AllometryRecord,
  DbhDistribution,
  PowerLawFit,
  SpeciesId,
} from '../src/core/types.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..');
const TALLO_CSV = resolve(REPO_ROOT, 'Tallo.csv');
const OUT_DIR = resolve(REPO_ROOT, 'data/allometry');

const SOURCE = 'Tallo — Jucker et al. 2022 (doi:10.1111/gcb.16302)';
const LICENSE = 'CC-BY 4.0';

/**
 * DATA-SPARSITY FALLBACK thresholds (DEC-010): below these, fall back to the
 * genus-level fit. Acer saccharinum (~24 usable rows) falls back to Acer.
 */
const MIN_HEIGHT_ROWS = 50;
const MIN_CROWN_ROWS = 30;

interface SpeciesSpec {
  speciesId: SpeciesId;
  taxon: string;
  genus: string;
}

const SPECIES: SpeciesSpec[] = [
  { speciesId: 'acer_saccharum', taxon: 'Acer saccharum', genus: 'Acer' },
  { speciesId: 'acer_saccharinum', taxon: 'Acer saccharinum', genus: 'Acer' },
  { speciesId: 'tilia_americana', taxon: 'Tilia americana', genus: 'Tilia' },
];

interface UsableRow {
  dbhCm: number;
  heightM: number;
  /** null when crown radius is absent or flagged as an outlier. */
  crownRadiusM: number | null;
}

/** Minimal RFC-4180-ish CSV line parser (handles double-quoted text fields). */
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') inQuotes = false;
      else cur += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}

/**
 * Read Tallo and bucket usable, NON-outlier rows by both species binomial and
 * genus name (so a genus fallback can reuse the same pass).
 */
function readUsableRows(): Map<string, UsableRow[]> {
  const text = readFileSync(TALLO_CSV, 'utf8');
  const lines = text.split(/\r?\n/);
  const header = parseCsvLine(lines[0]!);
  const col: Record<string, number> = {};
  header.forEach((c, i) => (col[c] = i));

  const byKey = new Map<string, UsableRow[]>();
  const push = (key: string, row: UsableRow): void => {
    let arr = byKey.get(key);
    if (!arr) {
      arr = [];
      byKey.set(key, arr);
    }
    arr.push(row);
  };

  for (let i = 1; i < lines.length; i++) {
    const ln = lines[i];
    if (!ln) continue;
    const r = parseCsvLine(ln);
    const species = r[col.species!]!;
    const genus = r[col.genus!]!;
    const heightOutlier = r[col.height_outlier!]!;
    const crownOutlier = r[col.crown_radius_outlier!]!;
    const dbhCm = Number.parseFloat(r[col.stem_diameter_cm!]!);
    const heightM = Number.parseFloat(r[col.height_m!]!);
    const crownRaw = Number.parseFloat(r[col.crown_radius_m!]!);

    // Height-fit gate: non-outlier height, positive finite dbh & height.
    if (heightOutlier !== 'N') continue;
    if (!Number.isFinite(dbhCm) || dbhCm <= 0) continue;
    if (!Number.isFinite(heightM) || heightM <= 0) continue;

    // Crown radius only contributes when present, positive, and non-outlier.
    let crownRadiusM: number | null = null;
    if (crownOutlier === 'N' && Number.isFinite(crownRaw) && crownRaw > 0) {
      crownRadiusM = crownRaw;
    }

    const row: UsableRow = { dbhCm, heightM, crownRadiusM };
    push(species, row);
    if (genus !== species) push(genus, row);
  }
  return byKey;
}

/** OLS fit of ln(y) = ln(a) + b·ln(x); returns the power law y = a·x^b. */
function fitPowerLaw(xs: number[], ys: number[]): PowerLawFit {
  const n = xs.length;
  if (n < 2) throw new Error(`fitPowerLaw needs ≥2 points, got ${n}`);
  const lx = xs.map((x) => Math.log(x));
  const ly = ys.map((y) => Math.log(y));
  const meanX = lx.reduce((s, v) => s + v, 0) / n;
  const meanY = ly.reduce((s, v) => s + v, 0) / n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = lx[i]! - meanX;
    const dy = ly[i]! - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  const b = sxy / sxx;
  const intercept = meanY - b * meanX;
  const a = Math.exp(intercept);

  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept + b * lx[i]!;
    const resid = ly[i]! - pred;
    ssRes += resid * resid;
  }
  const sigmaLog = Math.sqrt(ssRes / n);
  const r2 = syy === 0 ? 0 : 1 - ssRes / syy;
  return { a, b, sigmaLog, r2, n };
}

/** Linear-interpolation percentile (PERCENTILE.INC) on a sorted ascending array. */
function percentile(sortedAsc: number[], p: number): number {
  const n = sortedAsc.length;
  if (n === 0) throw new Error('percentile of empty array');
  if (n === 1) return sortedAsc[0]!;
  const rank = (p / 100) * (n - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const frac = rank - lo;
  return sortedAsc[lo]! + (sortedAsc[hi]! - sortedAsc[lo]!) * frac;
}

function dbhDistribution(dbhValues: number[]): DbhDistribution {
  const sorted = [...dbhValues].sort((x, y) => x - y);
  return {
    min: sorted[0]!,
    p10: percentile(sorted, 10),
    p50: percentile(sorted, 50),
    p90: percentile(sorted, 90),
    max: sorted[sorted.length - 1]!,
  };
}

/** Round to a stable number of significant figures for deterministic JSON. */
function round(value: number): number {
  // 10 significant figures: ample precision, no float-noise churn in the file.
  return Number(value.toPrecision(10));
}

function roundFit(fit: PowerLawFit): PowerLawFit {
  return {
    a: round(fit.a),
    b: round(fit.b),
    sigmaLog: round(fit.sigmaLog),
    r2: round(fit.r2),
    n: fit.n,
  };
}

function roundDistribution(d: DbhDistribution): DbhDistribution {
  return {
    min: round(d.min),
    p10: round(d.p10),
    p50: round(d.p50),
    p90: round(d.p90),
    max: round(d.max),
  };
}

function fitSpecies(spec: SpeciesSpec, byKey: Map<string, UsableRow[]>): AllometryRecord {
  const speciesRows = byKey.get(spec.taxon) ?? [];
  const speciesCrownRows = speciesRows.filter((r) => r.crownRadiusM !== null);

  // DEC-010 sparsity fallback: drop to genus when the species is too thin.
  const needFallback =
    speciesRows.length < MIN_HEIGHT_ROWS || speciesCrownRows.length < MIN_CROWN_ROWS;
  const level: 'species' | 'genus' = needFallback ? 'genus' : 'species';
  const rows = needFallback ? (byKey.get(spec.genus) ?? []) : speciesRows;
  const crownRows = rows.filter((r) => r.crownRadiusM !== null);

  const heightFromDbh = fitPowerLaw(
    rows.map((r) => r.dbhCm),
    rows.map((r) => r.heightM),
  );
  const crownRadiusFromDbh = fitPowerLaw(
    crownRows.map((r) => r.dbhCm),
    crownRows.map((r) => r.crownRadiusM!),
  );

  // DBH summary from the rows ACTUALLY USED (the height-fit set at the chosen level).
  const dbh = dbhDistribution(rows.map((r) => r.dbhCm));

  const record: AllometryRecord = {
    taxon: spec.taxon,
    speciesId: spec.speciesId,
    level,
    heightFromDbh: roundFit(heightFromDbh),
    crownRadiusFromDbh: roundFit(crownRadiusFromDbh),
    dbh: roundDistribution(dbh),
    source: SOURCE,
    license: LICENSE,
  };
  return record;
}

function main(): void {
  console.log(`Reading Tallo from ${TALLO_CSV} …`);
  const byKey = readUsableRows();
  mkdirSync(OUT_DIR, { recursive: true });

  for (const spec of SPECIES) {
    const record = fitSpecies(spec, byKey);
    const outPath = resolve(OUT_DIR, `${record.speciesId}.json`);
    writeFileSync(outPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    console.log(
      `${record.speciesId} (${record.level}): ` +
        `H = ${record.heightFromDbh.a.toFixed(4)}·dbh^${record.heightFromDbh.b.toFixed(4)} ` +
        `(n=${record.heightFromDbh.n}, r2=${record.heightFromDbh.r2.toFixed(3)}); ` +
        `crownR = ${record.crownRadiusFromDbh.a.toFixed(4)}·dbh^${record.crownRadiusFromDbh.b.toFixed(4)} ` +
        `(n=${record.crownRadiusFromDbh.n}, r2=${record.crownRadiusFromDbh.r2.toFixed(3)}); ` +
        `DBH p10/p50/p90 = ${record.dbh.p10.toFixed(1)}/${record.dbh.p50.toFixed(1)}/${record.dbh.p90.toFixed(1)} cm ` +
        `→ ${outPath}`,
    );
  }
  console.log('Done.');
}

main();
