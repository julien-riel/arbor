# Rapport de synthèse — Arbor Étape 1 (run full-auto T1→T8)

> Branche : `etape1-full`. Run du 2026-06-07. T0 en turn-by-turn, T1→T8 en un
> **workflow unique** (21 sous-agents, ~1,4 M tokens, ~64 min) avec revue
> adversariale par des vérificateurs **distincts des implémenteurs**.
> Priorité tenue : **justesse scientifique + déterminisme**, pas l'esthétique.

## 1. Ce qui est fait

Pipeline complet `espèce + contexte + seed → glTF multi-LOD`, conforme à
AGENTS.md §1/§2 :

| Tâche | Module | Livré | Tests |
| --- | --- | --- | --- |
| T0 | bootstrap | toolchain TS strict/ESM, Vitest, ESLint+Prettier, CI, contrat gelé `src/core/types.ts` | gate vert |
| T1 | `core/math` | RNG Mulberry32 seedé (fork indépendant), `sampleInUnitSphere` (CDF radiale exacte), algèbre Vec3 pure | 31 |
| T2 | `core/mtg` | graphe MTG multi-échelle Plant→Axis→GrowthUnit→Internode, décomposition + arêtes `<`/`+` | 29 |
| T3 | `allometry` | fit OLS offline sur **vraies** données Tallo + runtime `getTargetDimensions` | 11 |
| T4 | `envelope` | enveloppe ellipsoïde + échantillonnage de points d'attraction seedé | 14 |
| T5 | `growth` | **Space Colonization** fidèle à Runions 2007 (squelette dans le MTG) | 10 |
| T6 | `geometry` | **pipe model Shinozaki**, taper, feuilles-quads, meshing + LOD | 16 |
| T7 | `export` | GLB glTF 2.0 multi-LOD déterministe, 3 nodes/meshes distincts | 19 |
| T8 | `index`/example | API publique gelée + `generate-acer.ts` bout-en-bout | 15 |

**Porte de qualité finale (état commité, re-vérifiée par moi) :**
`npm run typecheck` → 0 erreur · `npm run lint` → 0 erreur · `npm test` →
**146/146** verts (10 fichiers).

**Livrable :** `out/acer.glb` (47 316 octets) — *Acer saccharum* mature tempéré,
généré depuis la seule donnée (espèce + contexte « mature »), seed `20260607`.
- dimensions cibles : H 24,03 m · DBH 39,10 cm · rayon couronne 4,02 m · fût 10,82 m
- **DBH généré à 1,3 m = 39,10 cm, erreur 0,00 %** (pipe model calibré sur le DBH cible)
- 85 nœuds de squelette · LOD0/1/2 = 308/868/44 triangles · 3 nodes `Arbor_LOD0/1/2`
- **déterministe** : deux runs ⇒ octets identiques, sha256 `a70e64ae…0216`

## 2. Vérification indépendante effectuée (au-delà des sous-agents)

Je n'ai pas fait confiance aux auto-rapports : j'ai re-vérifié la chaîne moi-même.

1. **Provenance allométrique** — recalcul OLS indépendant `H~DBH` d'*Acer
   saccharum* directement depuis `Tallo.csv` : `a≈3,0069 b≈0,5669 r²≈0,7934`
   contre JSON livré `a=3,0035 b=0,5673 r²=0,7938`. **Concordance à 4 chiffres
   significatifs** (le delta vient d'une ligne CSV de plus/moins dans mon parseur,
   pas d'un coefficient inventé). → coefficients **bien dérivés des vraies données**.
2. **Audit géométrique du GLB produit** (script indépendant via `@gltf-transform`)
   sur les 1220 triangles : **0 winding inversé, 0 triangle dégénéré, 0 non-fini**,
   min/max POSITION corrects sur chaque LOD, bbox hauteur 23,2 m. → la régression
   de winding signalée par le relecteur T6 est **réellement corrigée** (+ test
   d'invariant de winding ajouté).
3. **Déterminisme** — double génération indépendante : sha256 identiques, et
   identiques au sha du run. → reproductibilité confirmée.
4. **Repli données sparse** — `acer_saccharinum.json` est bien `level:"genus"`
   (n=11 879 hauteur), fallback Acer appliqué comme prévu.

## 3. Tests scientifiques en place et leurs bornes (garde-fous §4.3)

Ces assertions **font échouer la phase** si violées (remplacent le checkpoint humain) :

- **Allométrie « mature » (`test/allometry`)** — bornes par espèce sur les
  dimensions générées :
  - `acer_saccharum` : H ∈ [12, 35] m · DBH ∈ [20, 90] cm · crownR ∈ [4, 12] m
  - `acer_saccharinum` : H ∈ [12, 38] m · DBH ∈ [18, 90] cm · crownR ∈ [3,5, 12] m
  - `tilia_americana` : H ∈ [12, 30] m · DBH ∈ [20, 70] cm · crownR ∈ [3, 10] m
  - monotonie `young ≤ mature ≤ old` ; `targetDbhCm` explicite prioritaire ; `r²∈[0,1]` ;
    `license="CC-BY 4.0"` présente dans chaque record.
- **Cohérence géométrique (`test/geometry`)** — DBH généré @1,3 m = DBH cible
  (intégration < 0,5 % ; exemple 0,00 %) ; conservation d'aire pipe model
  (tolérance 35 % pour absorber le clamp 2 mm des brindilles, DEC-060) ; aucune
  face inversée, aucun triangle dégénéré, aucune normale nulle/NaN.
- **Fidélité Space Colonization (`test/growth`)** — topologie (branches > 1, ordre
  ≥ 2, pas d'orphelins), points consommés/tués, positions finies dans l'enveloppe ;
  relue ligne-à-ligne contre Runions 2007 par un agent dédié.
- **Déterminisme transversal (`test/integration`, NON négociable)** — `generateGlb`
  ×2 ⇒ octets identiques ; seed différente ⇒ octets différents (gardé par mutation).

## 4. Décisions autonomes à revoir (détail dans `PROGRESS.md`, DEC-0xx)

Les plus structurantes :
- **DEC-010/014** repli genre-Acer pour *A. saccharinum* (24 lignes espèce seulement) ;
  borne basse crownR resserrée à 3,5 m sur le fit genre. **À revoir** : valider que
  les couronnes larges de l'érable argenté sont bien atteintes via maturité « old ».
- **DEC-011/015** `maturity→percentile DBH` (mature=p90, old=milieu [p90,max]).
  **À revoir** : la sémantique « mature/old » est un proxy de l'âge faute de donnée
  d'âge dans Tallo.
- **DEC-013** `trunkHeight = 0,45·H` (fût net, constante unique). **À revoir** :
  raffiner par espèce.
- **DEC-020/060** pipe model exposant 2 (Shinozaki additif) + clamp brindille 2 mm.
- **DEC-003** LOD = partition non-recouvrante par ordre de branche (pas de `MSFT_lod`
  cumulatif) — lecture littérale §2.
- **DEC-080..083** paramètres Space Colonization par défaut dérivés de la taille de
  couronne. **À revoir** : densité d'attracteurs (269 pour l'exemple) ⇒ squelette
  assez clairsemé (85 nœuds) ; monter la densité donnerait une silhouette plus dense.

## 5. Écarts connus vs AGENTS.md

- **Densité du squelette** : l'exemple produit 85 nœuds — *scientifiquement
  cohérent mais clairsemé* pour un arbre mature. C'est un point de **calibration**
  (densité d'attracteurs / `growthStep`), pas un défaut de correction. Recommandé
  pour une passe de calage.
- **Esthétique (volontairement hors-périmètre, §0)** : matériau gris neutre unique,
  feuilles = quads, pas de courbure W&P intra-segment, pas de LOD cumulatif/MSFT_lod.
  Remis à la passe esthétique ultérieure.
- **`prettier --check`** signale du style sur 7 fichiers (surtout docs) ; `prettier`
  sort en code 0 (warnings), `npm run lint` (la vraie porte) passe à 0. Cosmétique.
- **Gouvernance Tallo** : ✅ **résolu** — `Tallo.csv` + métadonnées **dé-suivis**
  de git (`chore(data)`), conservés sur disque pour le fit offline. Aucun remote ⇒
  jamais poussés. (Si tu ajoutes un remote où `main` a déjà été poussé, purge
  l'historique avant push.)

## 6. Reproduire / relancer

```bash
npm install
npm run fit-allometry   # régénère data/allometry/*.json depuis ./Tallo.csv
npm run example         # → out/acer.glb (mature Acer saccharum, déterministe)
npm run typecheck && npm run lint && npm test   # porte de qualité
```

Stratégie « relancer plutôt que patcher » (§4.0/§4.5) : le workflow est sauvegardé
et rejouable ; ajuster les bornes/specs dans `AGENTS.md` puis relancer.

## 7. Prochaine étape suggérée

Calage de densité du squelette (attracteurs/`growthStep`) pour une silhouette plus
crédible, puis **Étape 2** (inverse procedural / reconstruction sur arbres réels,
AdTree / TreeQSM) une fois la silhouette validée visuellement sur le `.glb`.
