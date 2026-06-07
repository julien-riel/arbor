# PROGRESS.md — Arbor Étape 1 journal

> Journal d'avancement + **toutes les décisions hors-specs prises en autonomie**
> (AGENTS.md §4.6). Mis à jour en continu pendant le run full-auto.

## État des tâches

| Tâche | Sujet | État |
| --- | --- | --- |
| T0 | Bootstrap & conventions | ✅ done (turn-by-turn) |
| T1 | Noyau math & RNG seedé | ⏳ workflow |
| T2 | Représentation MTG-like | ⏳ workflow |
| T3 | Allométrie (offline + runtime) | ⏳ workflow |
| T4 | Enveloppe + échantillonnage | ⏳ workflow |
| T5 | Space Colonization | ⏳ workflow |
| T6 | Géométrie (pipe model, feuilles) | ⏳ workflow |
| T7 | Export glTF multi-LOD | ⏳ workflow |
| T8 | Exemple bout-en-bout + API | ⏳ workflow |

## Décisions hors-specs (à revoir au checkpoint final)

### T0 — Bootstrap
- **DEC-001 (tsconfig)** : `strict: true` activé + flags additionnels
  (`noImplicitOverride`, `noImplicitReturns`, `noUnusedLocals/Parameters`,
  `noFallthroughCasesInSwitch`). `noUncheckedIndexedAccess` et
  `exactOptionalPropertyTypes` **désactivés** : friction trop élevée sur le code
  numérique/buffers, risque de boucle d'agent (AGENTS.md §4.6) sans bénéfice de
  justesse proportionné. À reconsidérer en passe de durcissement.
- **DEC-002 (glTF deps)** : export glTF écrit à la main (déterministe, sans dép
  lourde) ; `@gltf-transform/core` ajouté **en devDependency seulement** pour
  re-valider/round-trip le `.glb` produit dans les tests. Pas de binaire natif.
- **DEC-003 (LOD)** : lecture littérale d'AGENTS.md §2 — les LODs sont une
  **partition par ordre de branche, non cumulative** : LOD0 = tronc/axe principal
  (ordre 0), LOD1 = branches d'ordre 1–2, LOD2 = rameaux (ordre ≥3) + feuilles.
  Leur union = l'arbre complet sans recouvrement. Les 3 meshes/nodes
  (`Arbor_LOD0/1/2`) sont tous référencés par la scène par défaut → s'ouvre dans
  un viewer standard, rend l'arbre complet sans z-fighting, et valide proprement
  (pas besoin de `MSFT_lod` ; une vraie passe LOD cumulative/MSFT_lod est remise
  à la passe esthétique). Satisfait « nodes/meshes distincts + viewer + validation ».
- **DEC-004 (lint déterminisme)** : `Math.random`/`Date.now` interdits par lint
  dans `src/` (autorisés dans `scripts/`+`examples/`). Garde-fou déterminisme.

### T3 — Allométrie (décisions de design pré-cadrées, à confirmer par le fit réel)
- **DEC-010 (fallback données sparse)** : *Acer saccharinum* n'a que ~24 lignes
  Tallo → repli **genre Acer** (n≈11 893) si n_espèce < seuil. *Acer saccharum*
  (~4841) et *Tilia americana* (~269) gardent un fit espèce. Seuil par défaut :
  n ≥ 50 (hauteur), n ≥ 30 avec rayon de couronne présent. `level` enregistré
  par record.
- **DEC-011 (maturity→DBH)** : Tallo n'a pas d'âge → `maturity` mappe sur un
  percentile de la distribution DBH ajustée (young≈p10, mature≈p50–p90, old≈p90).
  `context.targetDbhCm` explicite l'emporte. « Mature tempéré » de l'exemple =
  DBH au p90 par défaut.
- **DEC-012 (biome)** : Tallo n'a pas de colonne biome ; les 3 espèces MVP sont
  intrinsèquement tempérées nord-américaines → filtre biome = espèce (pas de
  filtrage latitude additionnel en Étape 1). `biome:'temperate'` seul supporté.

### T6 — Pipe model
- **DEC-020 (exposant pipe model)** : Shinozaki = section additive ⇒ exposant 2
  (aire conservée : aire(parent) = Σ aire(enfants)). Paramétrable ; défaut 2,0.

> Les agents du workflow ajoutent ici toute nouvelle décision ambiguë tranchée
> en autonomie, avec un identifiant DEC-0xx.
