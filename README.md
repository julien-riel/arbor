# Arbor

Procedural generator of scientifically-anchored 3D trees. Instead of artistic
parameters, Arbor derives a tree's external dimensions from real allometric data
([Tallo](https://doi.org/10.5281/zenodo.6637599), Jucker et al. 2022) and grows
its branch skeleton with a **Space Colonization** algorithm (Runions, Lane &
Prusinkiewicz 2007), closing the loop between measured DBH and generated branch
radii via the **pipe model** (Shinozaki et al. 1964). Output: glTF 2.0 multi-LOD.

> **Étape 1** delivers the procedural core. The success criterion is the
> *correctness of the model*, **not** render quality — materials are neutral
> placeholders and leaves are simple quads by design (see `AGENTS.md §0`).

## Quick start

```bash
npm install

# Offline: fit allometry coefficients from Tallo (requires Tallo.csv in repo root,
# downloaded separately — NOT committed). Writes data/allometry/*.json.
npm run fit-allometry

# End-to-end: generate a mature temperate Acer saccharum → out/acer.glb
npm run example

# Quality gate
npm run typecheck && npm run lint && npm test
```

## Pipeline

```
species + context
  → allometric coefficients (offline OLS on Tallo, embedded table)
  → target dimensions (height, DBH, crown radius)
  → crown envelope → attraction points
  → Space Colonization grows the skeleton (MTG-like multiscale graph)
  → geometry (pipe-model radii from DBH, taper, curvature, leaf quads) → mesh
  → glTF 2.0 multi-LOD export
```

Same `seed` + same options ⇒ byte-identical output (determinism is a tested
invariant).

## Species (MVP — temperate hardwoods)

- *Acer saccharum* (sugar maple)
- *Acer saccharinum* (silver maple)
- *Tilia americana* (American basswood)

## Data attribution

Allometric coefficients in `data/allometry/` are derived from **Tallo** (Jucker
et al. 2022, *Global Change Biology* 28(17):5254–5268,
DOI 10.1111/gcb.16302; data Zenodo DOI 10.5281/zenodo.6637599), licensed
**CC-BY 4.0**. The raw dataset is **not** redistributed here — only fitted
coefficients. See `data/allometry/ATTRIBUTION.md`.

## License

Code: MIT. Allometry coefficients: derived from CC-BY 4.0 data (attribution above).
