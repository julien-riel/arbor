/**
 * T4 — Crown envelope construction.
 *
 * Turns the allometry-derived {@link TargetDimensions} (the "what") into a
 * parametric crown volume (the start of the "how"). The envelope is the region
 * inside which Space Colonization (T5) samples its attraction points, so its
 * geometry must be derived purely and deterministically from the dimensions —
 * never hand-tuned per tree (AGENTS.md §0, §1).
 *
 * Geometry (frozen contract in core/types.ts, CrownEnvelope):
 *   crownHeight = heightM − trunkHeightM         (vertical span of the crown)
 *   center      = { x: 0, y: trunkHeightM + crownHeight/2, z: 0 }
 *   radii       = { x: crownRadiusM, y: crownHeight/2, z: crownRadiusM }
 *
 * With this, the envelope's top (center.y + radii.y) sits at the total tree
 * height and its bottom (center.y − radii.y) at the clear-bole height, so the
 * crown is enclosed exactly between the trunk and the apex.
 *
 * Per-species shape (DEC-052): silver maple (Acer saccharinum) has a markedly
 * broad, spreading crown, so its envelope is a horizontally broadened
 * *spheroid* rather than the default *ellipsoid*. The broadening is a fixed
 * proportional factor applied to the horizontal semi-axes only — it stays
 * DRIVEN BY the target crown radius and leaves the vertical extent (anchored to
 * crown height) and the center untouched.
 */

import type { CrownEnvelope, CrownShape, SpeciesId, TargetDimensions } from '../core/types.js';
import { vec3 } from '../core/math/vec3.js';

/**
 * Horizontal broadening factor for the silver-maple spheroid (DEC-052).
 * Acer saccharinum is one of the broadest-crowned temperate hardwoods; a 1.15×
 * widening of the horizontal semi-axes captures its spreading habit while
 * keeping the volume a function of the allometric crown radius.
 */
const SILVER_MAPLE_SPREAD = 1.15;

/** Species whose crown is modelled as a broadened spheroid (vs. ellipsoid). */
function crownShapeFor(species: SpeciesId): CrownShape {
  return species === 'acer_saccharinum' ? 'spheroid' : 'ellipsoid';
}

/** Horizontal broadening multiplier applied to the crown radius for a species. */
function horizontalSpreadFor(species: SpeciesId): number {
  return species === 'acer_saccharinum' ? SILVER_MAPLE_SPREAD : 1;
}

/**
 * Build the crown envelope for a tree from its target dimensions.
 *
 * Pure: identical (dim, species) inputs always yield a structurally identical
 * envelope. The vertical extent is anchored to the crown height; the horizontal
 * extent to the crown radius (optionally broadened per species).
 */
export function buildEnvelope(dim: TargetDimensions, species: SpeciesId): CrownEnvelope {
  const crownHeight = dim.heightM - dim.trunkHeightM;
  const verticalHalfExtent = crownHeight / 2;
  const horizontalRadius = dim.crownRadiusM * horizontalSpreadFor(species);

  return {
    shape: crownShapeFor(species),
    center: vec3(0, dim.trunkHeightM + verticalHalfExtent, 0),
    radii: vec3(horizontalRadius, verticalHalfExtent, horizontalRadius),
  };
}
