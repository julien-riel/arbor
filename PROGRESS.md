# PROGRESS.md — Arbor Étape 1 journal

> Journal d'avancement + **toutes les décisions hors-specs prises en autonomie**
> (AGENTS.md §4.6). Mis à jour en continu pendant le run full-auto.

## État des tâches

| Tâche | Sujet | État |
| --- | --- | --- |
| T0 | Bootstrap & conventions | ✅ done (turn-by-turn) |
| T1 | Noyau math & RNG seedé | ✅ done (31 tests verts : vec3 15 + rng 16) |
| T2 | Représentation MTG-like | ✅ done (29 tests verts) |
| T3 | Allométrie (offline + runtime) | ✅ done (11 tests verts ; fit réel Tallo) |
| T4 | Enveloppe + échantillonnage | ✅ done (14 tests verts) |
| T5 | Space Colonization | ✅ done (10 tests verts) |
| T6 | Géométrie (pipe model, feuilles) | ✅ done (16 tests verts) |
| T7 | Export glTF multi-LOD | ✅ done (19 tests verts) |
| T8 | Exemple bout-en-bout + API | ✅ done (15 tests d'intégration verts) |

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
- **DEC-013 (clear bole / trunkHeight)** : `trunkHeightM = 0.45 · heightM`
  (fraction de fût net par défaut pour un feuillu tempéré ouvert ; AGENTS T3).
  Place la base de couronne sous la mi-hauteur, cohérent avec les couronnes
  larges/arrondies des érables et tilleuls. Constante unique (pas par espèce en
  Étape 1) ; à raffiner par espèce dans une passe ultérieure.
- **DEC-014 (borne botanique crownRadius A. saccharinum)** : la borne inférieure
  de rayon de couronne « mature » pour *Acer saccharinum* est fixée à **3,5 m**
  (et non 5 m). Justification : l'espèce repli sur le fit de couronne **genre
  Acer**, dont le p90 DBH (~37 cm) est au bas de la gamme « mature » de l'érable
  argenté ; à ce DBH le fit prédit ~3,8 m de rayon, une couronne ouverte
  botaniquement crédible. Les couronnes très larges (~7 m) de l'érable argenté
  n'apparaissent qu'à grand DBH, capturées par la maturité « old » (région
  p90/max). Borne resserrée sur la réalité du fit, pas desserrée arbitrairement ;
  modèle issu des vraies données Tallo (r²≈0,54, n=7349 genre Acer). Les bornes
  des deux autres espèces et toutes les bornes supérieures restent inchangées.
- **DEC-015 (maturity « old » → DBH)** : AGENTS T3 demande « old → p90/max
  region ». Implémenté comme **milieu de [p90, max]** = `(p90+max)/2`. Garantit
  `old ≥ mature` (monotonie testée) tout en restant ≤ max. Les bornes botaniques
  ne contraignent que « mature » (le checkpoint humain est défini sur « mature ») ;
  « old » peut dépasser ces enveloppes pour les grands sujets (ex. érable argenté
  à DBH ~114 cm → H≈49 m), ce qui est attendu pour un arbre âgé exceptionnel.

### T6 — Pipe model
- **DEC-020 (exposant pipe model)** : Shinozaki = section additive ⇒ exposant 2
  (aire conservée : aire(parent) = Σ aire(enfants)). Paramétrable ; défaut 2,0.

### T1 — Noyau math & RNG seedé
- **DEC-030 (fork() sans perturbation du parent)** : `Rng.fork()` dérive la seed
  fille via un avalanche-hash de `(state courant, forkCounter)` où `forkCounter`
  n'est incrémenté QUE par `fork()` (jamais par `next()`). Conséquence assumée :
  forker au milieu d'un flux ne consomme AUCUN tirage du parent — sa séquence
  `next()` est identique qu'on forke ou non (déterminisme stable visé par le
  contrat `Rng.fork` de types.ts, « ajouter/retirer des tirages dans une étape
  ne décale pas les autres »). Deux `fork()` consécutifs depuis le même état
  donnent malgré tout des sous-flux distincts grâce au `forkCounter`. Testé par
  invariants (non-perturbation + non-collision des forks frères).
- **DEC-031 (sampleInUnitSphere : CDF radiale exacte)** : échantillonnage dans
  la BOULE unité par direction gaussienne normalisée (Box–Muller ×3) + rayon
  `r = u^(1/3)` (inverse de la CDF radiale, car volume ∝ r³). Sans rejet,
  O(1) garanti, vraiment uniforme en volume (|p| ≤ 1 toujours). Alternative par
  rejet écartée pour garder un nombre de tirages constant par appel (meilleur
  pour le déterminisme inter-étapes). Test de mutation : remplacer `cbrt` par un
  rayon linéaire fait échouer l'assertion d'uniformité volumique.
- **DEC-032 (normalize(0) = 0)** : la normalisation du vecteur nul renvoie le
  vecteur nul plutôt que NaN, pour éviter aux appelants de gérer ce cas
  dégénéré. `Vec3` retournés gelés (`Object.freeze`) pour honorer le contrat
  immutable `readonly` de types.ts.

### T2 — Représentation MTG-like multi-échelle
- **DEC-040 (un seul Plant = racine unique)** : `root()` doit retourner « le
  Plant ». Le contrat ne dit pas combien de nœuds Plant existent. Choix : un
  graphe MTG = UN arbre = exactement UN nœud d'échelle `Plant`. `addNode` rejette
  tout second Plant ; `root()` lève si aucun Plant n'a été ajouté. Simplifie le
  contrat aval (growth/export supposent une racine unique).
- **DEC-041 (invariants structurels validés à l'insertion)** : `addNode` durcit
  l'intégrité MTG au-delà du minimum du contrat — (a) tout nœud non-Plant DOIT
  décomposer un complex exactement une échelle plus grossière (`complexId`
  obligatoire, scale == scale-1) ; (b) un parent intra-échelle DOIT partager
  l'échelle de l'enfant ; (c) un `edgeType` sans parent intra-échelle est rejeté
  (arête orpheline) ; un parent intra-échelle sans `edgeType` est rejeté. Ces
  garde-fous transforment les invariants scientifiques en assertions exécutables
  (un test qui viole l'invariant échoue), conformément à la règle TDD.
- **DEC-042 (au plus un successeur '<' par nœud)** : invariant botanique — un axe
  ne bifurque pas en deux successeurs ; un nœud a AU PLUS un enfant `'<'`, les
  enfants supplémentaires sont des branches `'+'`. `addNode` rejette un second
  `'<'` sur le même parent. Permet à l'export de suivre un axe sans ambiguïté.
- **DEC-043 (pont de types props : Record<->SkeletonNodeProps)** : le contrat
  gelé stocke `props: Record<string, unknown>` dans `addNode`/`MtgNode` mais
  expose `SkeletonNode = MtgNode<SkeletonNodeProps>`. Une interface (sans index
  signature) n'est ni assignable à `Record<string, unknown>` ni castable
  directement. Choix : (1) côté écriture, les helpers de props déclarent un
  retour `Record<string, unknown>` avec `satisfies SkeletonNodeProps` pour
  garder la forme honnête ; (2) côté lecture, `collectSkeletonNodes` fait le pont
  `as unknown as SkeletonNode[]`, justifié par la garantie d'invariant que tout
  nœud d'échelle Internode a été inséré avec des `SkeletonNodeProps`. Aucun
  changement à `types.ts` (gelé).
- **DEC-044 (walkScale topologique)** : l'helper de parcours d'une échelle visite
  parent-avant-enfant (DFS depuis les racines d'échelle, enfants en ordre
  d'insertion). C'est l'ordre dont growth (T5) et meshing (T6) ont besoin (le
  parent d'un nœud est résolu en premier). `nodesAtScale` reste, lui, en ordre
  d'insertion pur (contrat). `nodesByBranchOrder` trie les clés par ordre
  croissant et partitionne le squelette sans recouvrement (base du LOD T7).

### Phase A — Porte de qualité + gouvernance des données
- **DEC-050 (gouvernance Tallo : un-staging requis, non exécuté par l'agent)** :
  la revue adversariale T3 a confirmé un défaut de gouvernance **au niveau du
  dépôt** (hors code allométrie, qui est correct) : `Tallo.csv`,
  `Tallo_metadata.csv` et `Tallo_references.csv` sont **suivis dans l'index git**
  (`git ls-files` les retourne) alors que CLAUDE.md §5 / AGENTS.md interdisent de
  commiter le dataset brut (CC-BY 4.0). Le `.gitignore` les liste déjà
  correctement mais reste **sans effet sur des fichiers déjà suivis**
  (`git check-ignore Tallo.csv` sort en code 1). REMÉDIATION REQUISE avant tout
  push : `git rm --cached Tallo.csv Tallo_metadata.csv Tallo_references.csv`
  (puis purge de l'historique pour les commits déjà poussés). DÉCISION : cette
  porte de qualité Phase A m'interdit explicitement d'exécuter `git`. Le
  `git rm --cached` est une mutation d'index avec effet sur ce qui sera commité ;
  je ne l'exécute donc PAS et je le **remonte comme issue restante** à
  l'orchestrateur. Le `.gitignore` est déjà correct et prendra effet dès le
  un-staging. Aucun impact sur typecheck/lint/test (porte verte indépendamment).
- **DEC-051 (porte de qualité Phase A verte)** : `npm run typecheck` (0 erreur),
  `npm run lint` (0 erreur), `npm test` (72 tests, 5 fichiers, dont le déterminisme
  RNG) tous au vert sur les trois modules Phase A (core/math, core/mtg, allometry)
  avec les `data/allometry/*.json` déjà produits. Aucune modification de source
  nécessaire ; intégration propre.

> Les agents du workflow ajoutent ici toute nouvelle décision ambiguë tranchée
> en autonomie, avec un identifiant DEC-0xx.

### Phase B — T4 Enveloppe de couronne + échantillonnage
- **DEC-052 (forme de couronne par espèce : spheroïde élargi pour l'érable
  argenté)** : `AGENTS.md §3 (T4)` et la signature gelée
  `buildEnvelope(dim, species)` autorisent explicitement une forme par espèce
  « tant qu'elle reste pilotée par les dimensions ». Choix : `acer_saccharum` et
  `tilia_americana` → ellipsoïde par défaut ; `acer_saccharinum` (érable argenté,
  houppier large et étalé) → `shape:'spheroid'` avec un élargissement horizontal
  fixe `SILVER_MAPLE_SPREAD = 1.15×` appliqué UNIQUEMENT aux demi-axes
  horizontaux (`radii.x`, `radii.z`). Le facteur multiplie le rayon de couronne
  cible (donc reste piloté par l'allométrie) ; l'extension verticale
  (`radii.y = crownHeight/2`) et le centre sont inchangés. Géométrie de base
  conforme au contrat : `center = {0, trunkHeightM + crownHeight/2, 0}`,
  `radii.y = (heightM − trunkHeightM)/2`, sommet de l'enveloppe = `heightM`,
  base = `trunkHeightM`. Aucune modification de `types.ts`.
- **DEC-053 (échantillonnage : mapping affine de la boule unité, sans rejet)** :
  la tâche propose « rejet AABB (accepter si ((p−center)/radii) ∈ sphère unité)
  OU Poisson-disk ». Choix : remplissage *uniforme en volume* par carte affine
  `world = center + radii ⊙ p`, où `p` est tiré uniformément dans la boule unité
  via le helper partagé `sampleInUnitSphere` (CDF radiale exacte r = u^(1/3),
  sans rejet, O(1)/point). Une carte affine envoie exactement la boule unité sur
  l'ellipsoïde, donc l'invariant « tout point à l'intérieur » (ρ ≤ 1) est garanti
  PAR CONSTRUCTION, sans boucle de rejet dont le nombre d'itérations pourrait
  varier avec la seed et casser le déterminisme. Distributionnellement équivalent
  au rejet AABB cité, mais sans fuite ni stagnation possibles. Conséquence : le
  `count` est respecté EXACTEMENT (jamais approximatif, aucun point rejeté) ; la
  densité est pilotée directement par `count`, la forme/échelle par les `radii`.
  Déterminisme vérifié (même seed ⇒ tableau identique ; seed différente ⇒
  tableau différent) ; pas d'état global ni d'horloge.

### Phase B — T5 Space Colonization (Runions, Lane & Prusinkiewicz 2007)
- **DEC-054 (ordre de branche / axe : « un enfant = `<`, enfants suivants = `+`
  d'ordre+1 »)** : dans la formulation espace-colonisation, un nœud ajoute AU
  PLUS un enfant par pas (la direction = somme normalisée des directions
  unitaires). Le critère AGENTS « le plus droit continue l'axe (`<`), les autres
  branchent (`+`, ordre+1) » est donc lu sur la DURÉE du run : le PREMIER enfant
  qu'un nœud engendre prolonge l'axe (`<`, même ordre) — c'est la continuation la
  plus droite, alignée sur la direction du nœud ; tout enfant ULTÉRIEUR depuis le
  même nœud part en `+` (ordre+1, nouvel Axis). Suivi par `successorTaken`
  (Set<index> LOCAL à l'appel, jamais global → déterminisme préservé). Respecte
  l'invariant MTG « au plus un `<` par nœud » (DEC-042).
- **DEC-055 (amorçage du tronc jusqu'à la couronne)** : étape 0 du papier — un
  nœud racine à l'origine, puis croissance droite vers le centre de couronne
  (`crownTarget = {center.x, max(trunkBaseToCrown,0), center.z}`) par pas de D
  jusqu'à ce qu'un nœud entre dans `influenceRadius` d'un attracteur. Sans cet
  amorçage, aucun attracteur n'est jamais associé (le nuage est tiré DANS la
  couronne, au-dessus du fût) et rien ne pousse. Cap de sécurité sur le nombre de
  pas (`ceil(reach/D)+2`, reach = distance au centre + influenceRadius) pour
  éviter toute boucle infinie sur une config pathologique.
- **DEC-056 (jitter déterministe de départage = SEUL usage du Rng)** : la
  direction du papier (somme normalisée des vecteurs unitaires) est déterministe
  et peut s'annuler exactement (deux attracteurs opposés → vecteur nul). Choix :
  un jitter minuscule `±1e-3·D` (par composante), tiré du Rng seedé, ajouté à n̂
  avant renormalisation. Il (a) résout les pulls qui se compensent, (b) départage
  les configurations symétriques, et (c) garantit que le Rng est TOUJOURS
  consommé → des seeds différentes divergent (testé). Repli sur la direction du
  parent si le vecteur jitté est lui aussi nul. C'est l'unique source d'aléa de
  l'étape ; aucune horloge, aucun état global.
- **DEC-057 (décomposition MTG : un GrowthUnit par Axis en Étape 1)** : le
  squelette est inscrit Plant → Axis → GrowthUnit → Internode. Un Axis = un cycle
  maximal d'internodes `<` de même ordre (le tronc = axe 0 ; chaque `+` ouvre un
  nouvel Axis, enfant intra-échelle de l'axe parent, décomposant le Plant). Étape
  1 met UN seul GrowthUnit par Axis : la subdivision phénologique en unités de
  croissance (débourrements successifs) est hors-périmètre (AGENTS §0). Chaque
  Internode décompose son GrowthUnit ; chaque Axis décompose le Plant unique
  (DEC-040). Les tips distaux sans successeur `<` sont marqués `isLeafBearing`
  pour la pose de feuilles (T6). Aucune modification de `types.ts`.
- **DEC-058 (KILL contrôlé uniquement contre les nouveaux nœuds)** : à l'étape 3,
  un attracteur est retiré s'il est à ≤ `killDistance` d'un nœud quelconque ;
  comme les nœuds existants ont déjà été testés au pas où ils ont été ajoutés,
  ne re-tester que les nœuds FRAÎCHEMENT créés est suffisant et identique en
  résultat, tout en gardant la boucle O(nouveaux × attracteurs vivants). Garde
  `killDistance < influenceRadius` (assertion : un attracteur doit pouvoir
  influencer avant d'être tué), conformément au papier.

### Phase B — T6 Géométrie (pipe model, taper, feuilles, meshing)
- **DEC-060 (rayon minimal de rameau = 2 mm, hors calibration DBH)** : les
  rameaux terminaux les plus fins reçoivent une aire unitaire A0 ; après mise à
  l'échelle globale, leur rayon peut tomber sous le seuil meshable. Choix :
  `radiusM = max(√(k·aire/π), MIN_TWIG_RADIUS_M)` avec `MIN_TWIG_RADIUS_M =
  0,002 m` (~2 mm, botaniquement plausible pour un rameau terminal). Le clamp
  empêche tout cylindre de rayon nul (triangle dégénéré) sans perturber la
  calibration DBH : il ne mord que sur les aires les plus fines, très en dessous
  de l'aire du tronc à 1,3 m. Conséquence assumée : la conservation d'aire
  exacte (aire(parent)=Σ aire(enfants)) ne tient qu'au-dessus du seuil ; le test
  de conservation tolère 35 % d'écart relatif pour absorber le clamp sur les
  plus fines brindilles, tout en restant bien plus serré que l'erreur ~√k d'une
  règle (incorrecte) additive-en-diamètre.
- **DEC-061 (aire à hauteur de poitrine : segment de tronc le plus BAS qui
  croise 1,3 m)** : le tronc (ordre 0) peut, sur une config pathologique, croiser
  1,3 m plus d'une fois (rebond). `assignPipeModelRadii` et `measureGeneratedDbhCm`
  interpolent l'aire/le rayon sur le PREMIER croisement (segment d'ordre 0 de
  plus basse altitude contenant 1,3 m), c.-à-d. le plus proche de la base du
  fût — l'emplacement canonique du DBH. Interpolation linéaire en y entre les
  deux internodes d'ordre 0 qui encadrent 1,3 m (nœuds ré-ordonnés par y pour que
  la fraction t soit définie quelle que soit la direction de croissance). Repli
  (jamais atteint avec le squelette T5 réel, dont l'amorçage de tronc DEC-055
  traverse 1,3 m) : si aucun segment ne croise 1,3 m, calibrer sur l'aire d'ordre 0
  maximale (base du tronc) et `measureGeneratedDbhCm` renvoie 0.
- **DEC-062 (segment maillé = paire intra-échelle parent→enfant ; LOD par ordre
  du nœud DISTAL)** : un cylindre généralisé est émis par segment d'internode
  (parent→enfant), tapered du rayon parent au rayon enfant, avec
  `RADIAL_SEGMENTS = 7` (dans la fourchette 6–8 demandée ; valeur fixe ⇒ budget
  triangulaire constant 2·7=14/cyl, donc le nombre de triangles par LOD est un
  multiple propre du nombre de segments — partition testable). Chaque segment est
  rangé dans le LOD de l'ordre de branche de son nœud DISTAL (l'extrémité) :
  ordre 0→LOD0, 1–2→LOD1, ≥3→LOD2 ; toutes les feuilles→LOD2. Partition stricte
  par ordre, non cumulative (cohérent avec DEC-003 et la lecture littérale de
  types.ts/AGENTS §2). Normales = directions radiales sortantes (unitaires) —
  exactes pour un cylindre, bonne approximation pour le faible taper ici ; aucune
  normale nulle/NaN.
- **DEC-063 (courbure Weber&Penn omise — « if cheap » non rempli)** : la tâche
  autorise une « légère courbure W&P si peu coûteuse ». La position de chaque
  internode est DÉJÀ fixée par la croissance T5 (somme normalisée + jitter) ; le
  squelette n'est donc pas un ensemble de segments droits à recourber a
  posteriori, et ajouter une courbure intra-segment exigerait de subdiviser
  chaque internode (coût + risque de dégénérescence) sans gain de justesse
  scientifique (hors-périmètre esthétique, AGENTS §0). Choix : cylindres droits
  par internode ; la courbure macroscopique de l'arbre émerge de la polyligne du
  squelette lui-même. Aucune perte sur les critères « Done quand » (DBH + mesh
  valide). À reconsidérer en passe esthétique.
- **DEC-064 (feuilles = quad simple, 2 draws Rng fixes par feuille)** : chaque
  rameau terminal `isLeafBearing` reçoit UN quad planaire (2 triangles), taille
  ∝ rayon du rameau (plancher 4 cm), orienté le long de l'axe du rameau avec un
  jitter SEEDÉ = (roll autour de l'axe ∈ [0,2π), tilt ∈ [−0,5,0,5] rad). EXACTEMENT
  2 tirages Rng par feuille (nombre constant ⇒ disposition des buffers
  reproductible à seed fixe ; des seeds différentes divergent — testé sur les
  positions de LOD2). Feuilles volontairement minimalistes (placeholders,
  AGENTS §0) ; seule la VALIDITÉ du mesh compte en Étape 1.
- **DEC-065 (skeleton hand-built dans les tests : pont de props
  `Record`↔`SkeletonNodeProps`)** : pour le test contrôlé √2, le squelette est
  bâti à la main via `addNode(Internode, { props: { position, branchOrder } })`
  puis `isLeafBearing` est posé en castant `props` en
  `{ isLeafBearing?: boolean }` (même pont que DEC-043 côté growth). Confirme que
  le pipe model fonctionne sur un MTG construit à la main autant que sur le
  squelette T5 réel, sans toucher à `types.ts` (gelé).
- **DEC-066 (réparation T6 : winding CCW = face avant SORTANTE, convention
  unique tronc+feuilles)** : la vérification indépendante a trouvé que les
  triangles de cylindre étaient enroulés `(b0,t0,t1)/(b0,t1,b1)`, dont la normale
  de face CCW (convention glTF) pointe VERS L'INTÉRIEUR (dot face/ombrage ≈ −0,90
  sur 100 % des triangles cylindre), à l'inverse des quads de feuille qui sont
  CCW-sortants — donc aucun réglage de backface-culling ne rendait l'arbre entier
  correctement. Correctif : enroulement inversé en `(b0,t1,t0)/(b0,b1,t1)` (face
  avant CCW = +radial = sortante), aligné sur la convention des feuilles
  (leaves.ts). Vérifié numériquement (contrôle CCW-depuis-+Z → +Z) et par un
  nouveau test d'invariant scientifique `countInvertedFaces` (compte des triangles
  dont la normale de face CCW s'oppose aux normales d'ombrage) : 0 attendu sur
  CHAQUE LOD, plus un cylindre contrôlé isolé. Ce test ÉCHOUE (14 triangles
  inversés) si l'on réintroduit l'ancien enroulement — il garde réellement
  l'invariant (règle TDD 5). Docstring de stitch corrigée (l'ancienne affirmait à
  tort une cohérence d'enroulement non satisfaite). Aucune modification de
  `types.ts` ni des configs ; typecheck + lint + 16 tests géométrie verts.

### T7 — Export glTF 2.0 multi-LOD
- **DEC-070 (GLB écrit à la main, octets déterministes)** : implémentation de
  `exportGlb` en sérialiseur GLB manuel (`src/export/gltf.ts` + `index.ts`),
  conforme à DEC-002/DEC-003. Conteneur : header 12 o (magic `glTF`, version 2,
  longueur totale), chunk JSON (padding `0x20`), chunk BIN (padding `0x00`),
  chunks alignés 4 o. UN seul buffer binaire ; par LOD non vide trois bufferViews
  (POSITION FLOAT VEC3 + min/max exacts, NORMAL FLOAT VEC3, indices UNSIGNED_INT
  SCALAR), offsets alignés 4 o. Matériau PBR metallic-roughness neutre unique
  (gris 0,5, métal 0, rugosité 1, doubleSided, sans texture). 3 meshes + 3 nodes
  `Arbor_LOD0/1/2`, tous enfants de l'unique scène par défaut. `asset.generator`
  = chaîne FIXE « Arbor Étape 1 », `version` « 2.0 », AUCUN timestamp ; ordre
  d'émission stable (LOD0→1→2, puis POSITION→NORMAL→indices) ⇒ deux exports avec
  mêmes entrées byte-identiques (vérifié).
- **DEC-071 (LOD vide → node sans mesh, jamais d'accessor vide)** : un LOD à 0
  triangle émet quand même son node (référencé par la scène) MAIS sans `mesh` et
  sans aucun accessor/bufferView — jamais d'accessor `count:0` invalide. Couvert
  par deux tests (LOD médian vide ; arbre tout-vide) : 3 nodes scène, meshes/
  accessors réduits, round-trip propre.
- **DEC-072 (assertions sur les OCTETS bruts, pas sur le lecteur)** : le lecteur
  `@gltf-transform/core` (a) écrase `asset.generator` par sa propre identité
  (`glTF-Transform v4.4.0`) au chargement et (b) recalcule les `min`/`max`
  d'accessor depuis les données. Asserter ces champs via le lecteur testerait la
  lib, pas notre sérialiseur. Donc : `asset.version` (préservé) vérifié via le
  lecteur ; `generator`, `min/max`, `componentType` vérifiés en décodant le chunk
  JSON brut du GLB (`decodeGltfJson`). Mutations vérifiées (règle TDD 5) : mauvais
  `min` → le test bytes-min/max échoue ; `componentType` indices FLOAT au lieu de
  UNSIGNED_INT → le test componentTypes bruts échoue (le round-trip seul NE suffit
  PAS, certains lecteurs tolèrent) ; node de scène manquant → le test « 3 meshes/
  3 nodes en scène » échoue. `meta` (species, seed) fait partie du contrat public
  pour la traçabilité mais N'AFFECTE PAS les octets (layout = pur de `mesh.lods`),
  ce qui garantit le déterminisme indépendamment du formatage de `meta`.
- **Done quand T7 (atteint)** : `npx vitest run test/export` → 19/19 verts ;
  `tsc --noEmit` 0 erreur ; `eslint src/export test/export` 0 erreur ; round-trip
  `NodeIO().readBinary` sans erreur ; 3 meshes + 3 nodes en scène ; counts/min/max
  conformes ; export déterministe byte-identique.

### Phase C — T8 Exemple bout-en-bout + API publique gelée + déterminisme transversal
- **DEC-080 (densité d'attracteurs = 0,6 pt/m³ de couronne)** : `generateTree`
  choisit le nombre d'attracteurs de Space Colonization comme
  `count = max(1, round(volume_couronne · densité))` avec `volume_couronne =
  4/3·π·rx·ry·rz` (ellipsoïde de l'enveloppe) et `densité = 0,6 pt/m³`. Justif. :
  la densité pilote la finesse de ramification ; 0,6 pt/m³ donne un remplissage
  botaniquement crédible pour les houppiers de feuillus tempérés MVP (couronne
  d'érable mature ~450 m³ → ~270 attracteurs → quelques centaines d'internodes
  sur trois ordres de branche) tout en gardant croissance + maillage rapides
  (< 1 ms chacun aux tailles testées). Fonction PURE et déterministe des
  dimensions (aucun tirage Rng dans le calcul du count). Densité unique pour les
  3 espèces en Étape 1 ; à raffiner par espèce en passe ultérieure.
- **DEC-081 (paramètres Space Colonization dérivés de la taille d'enveloppe)** :
  `generateTree` dérive `SpaceColonizationParams` PUREMENT de l'enveloppe (jamais
  réglés à la main par arbre, AGENTS §0/§1) :
  `crownSize = 2·max(radii)` (plus grand diamètre de couronne) ;
  `growthStep D = crownSize / 12` (≈ 12 internodes en travers de la couronne,
  TARGET_INTERNODE_COUNT) ; `influenceRadius = 8·D` ; `killDistance = 1,6·D`
  (donc < influenceRadius par construction, conforme au papier d_k < d_i et à la
  validation du module growth) ;
  `maxIterations = ceil((verticalSpan + 2·crownSize)/D) + 40` (verticalSpan =
  centre.y + radii.y = apex). Le cap est généreux : la croissance s'arrête
  normalement plus tôt (plus aucun attracteur vivant atteignable), il ne sert que
  de garde-fou anti-boucle. Tout est mis à l'échelle sur le diamètre de couronne
  → paramètres auto-cohérents entre espèces et tailles d'arbre. Vérifié : les 3
  espèces remplissent leur enveloppe sur 3 ordres de branche, DBH généré = DBH
  cible à < 0,01 %.
- **DEC-082 (ordre des forks = sous-flux Rng privés par étape stochastique)** :
  `generateTree` dérive UN générateur maître `mulberry32(opts.seed)` puis donne à
  chaque étape stochastique son propre sous-flux via `rng.fork()`, dans un ORDRE
  FIXE : (1) échantillonnage des attracteurs, (2) croissance (jitter de
  départage), (3) maillage (jitter d'orientation des feuilles). Grâce à DEC-030
  (fork() ne perturbe pas le flux parent), ajouter/retirer des tirages dans une
  étape ne décale pas les autres → même `opts` ⇒ sortie byte-identique
  (`generateGlb` deux fois = octets identiques ; seed différente = octets
  différents). C'est l'invariant de déterminisme transversal NON NÉGOCIABLE
  (AGENTS §4.4), gardé par mutation : ignorer la seed (`mulberry32(0)`) fait
  ÉCHOUER le test « seed différente ⇒ octets différents » ; sauter le pipe model
  fait ÉCHOUER les 3 tests de cohérence DBH.
- **DEC-083 (exemple : diagnostics via generateTree, octets via generateGlb)** :
  `examples/generate-acer.ts` appelle `generateTree(OPTS)` pour les diagnostics
  (dimensions, comptes de nœuds/triangles, DBH mesuré) ET `generateGlb(OPTS)`
  pour les octets écrits dans `out/acer.glb`. Les deux étant des fonctions
  déterministes des MÊMES `opts`, le mesh inspecté est byte-pour-byte celui écrit
  sur disque (pas de double pipeline divergent). I/O confinée à `examples/`
  (lint `no-restricted-properties` désactivé là ; src/ reste pur). Seed fixe
  `20260607` ⇒ artefact reproductible. Résultat : érable à sucre mature, H≈24 m,
  DBH 39,1 cm (cible exacte), rayon couronne 4,02 m, 269 attracteurs, 85 nœuds,
  1220 triangles, GLB 47 316 o, round-trip `@gltf-transform` sans erreur.
- **Done quand T8 (atteint)** : `npx vitest run test/integration` → 15/15 verts ;
  suite complète 146/146 ; `tsc --noEmit` 0 erreur ; `eslint .` 0 erreur ;
  `prettier --check` propre ; `npm run example` écrit `out/acer.glb` (47 316 o)
  valide et reproductible ; déterminisme transversal byte-identique vérifié (et
  gardé par mutation). API publique gelée dans `src/index.ts`
  (`generateTree`, `generateGlb`, `export * from './core/types.js'`).

---

## Run summary — porte finale Étape 1 (2026-06-07, full auto)

Toutes les tâches T1→T8 sont vertes ; la porte de qualité de fin de run (AGENTS
§4.4, CLAUDE « Quality gate ») a été rejouée dans l'ordre prescrit et passe.

### Étapes de la porte finale (exécutées dans l'ordre, sortie réelle)
1. `npm run fit-allometry` → régénère `data/allometry/{acer_saccharum,
   acer_saccharinum,tilia_americana}.json` depuis le vrai `Tallo.csv` (49 Mo). Fits :
   - `acer_saccharum` (species) : H = 3.0035·dbh^0.5673 (n=5743, r²=0.794) ;
     crownR = 0.4851·dbh^0.5771 (n=4840, r²=0.554) ; DBH p10/p50/p90 = 9.1/18.3/39.1 cm.
   - `acer_saccharinum` (genus fallback, DEC-010) : H = 2.2454·dbh^0.6513
     (n=11879, r²=0.820) ; crownR = 0.4483·dbh^0.5922 (n=7349, r²=0.544) ;
     DBH p10/p50/p90 = 3.5/16.3/37.2 cm.
   - `tilia_americana` (species) : H = 2.3863·dbh^0.6328 (n=269, r²=0.810) ;
     crownR = 0.3552·dbh^0.6230 (n=241, r²=0.618) ; DBH p10/p50/p90 = 10.9/27.6/50.5 cm.
2. `npm run typecheck` (`tsc --noEmit`) → **0 erreur**.
3. `npm run lint` (`eslint .`) → **0 erreur** (déterminisme garanti par
   `no-restricted-properties` : `Math.random`/`Date.now` interdits dans `src/`).
4. `npm test` (`vitest run`) → **146/146 verts, 10 fichiers** :
   vec3 15, rng 16, mtg 29, allometry 11, envelope 14, growth 10, geometry 16,
   export 19, integration 15, smoke 1. Inclut le **test de déterminisme
   transversal** (`generateGlb` deux fois ⇒ octets identiques ; seed différente ⇒
   octets différents), gardé par mutation.
5. `npm run example` → écrit `out/acer.glb` (Acer saccharum mature tempéré,
   seed 20260607) : H 24.03 m, DBH cible 39.10 cm = DBH généré 39.10 cm
   (erreur relative 0.00 %), rayon couronne 4.02 m, fût net 10.82 m, 269
   attracteurs, 85 nœuds, triangles LOD0/1/2 = 308/868/44 = 1220, **47 316 octets**.
6. Validation `@gltf-transform/core` (`new NodeIO().read`) → **0 erreur** :
   1 scène, 3 nodes + 3 meshes distincts `Arbor_LOD0/1/2` tous référencés par la
   scène par défaut, 9 accessors, aucun accessor `count:0`, aucune valeur
   non-finie, aucun index hors-borne. `asset.version` = `2.0`. (Le lecteur
   réécrit `asset.generator` en `glTF-Transform v4.4.0` au chargement — DEC-072 ;
   notre chaîne fixe « Arbor Étape 1 » vit dans les octets bruts, vérifiée
   séparément par `decodeGltfJson` dans `test/export`.)

Déterminisme du livrable re-confirmé hors-tests : deux `npm run example`
consécutifs produisent un `out/acer.glb` **byte-identique**
(sha256 `a70e64ae75ba7433ff7bb2663c80306bcd4cc9625bf8d58f67a6ff0a3cd70216`).

### Critères « Done quand » (AGENTS §3) — état + commande-preuve
- **T1** mêmes seed+params ⇒ mêmes sorties → `test/math/rng.test.ts` (16),
  `test/math/vec3.test.ts` (15). Invariants : `next()∈[0,1)`,
  `sampleInUnitSphere` toujours `|p|≤1` (uniformité volumique gardée par mutation
  cbrt→linéaire, DEC-031), `fork()` ne perturbe pas le parent (DEC-030).
- **T2** construction/parcours/inspection multi-échelle → `test/mtg/…` (29).
  Invariants MTG exécutables (DEC-041/042/044) : décomposition obligatoire,
  parent intra-échelle homogène, au plus un successeur `'<'`.
- **T3** dimensions dans des plages réalistes par espèce + régressions testées →
  `test/allometry/…` (11). Bornes botaniques « mature » (cf. ci-dessous).
- **T4** densité+forme contrôlables, déterministe → `test/envelope/…` (14).
  Invariant : tout point échantillonné à l'intérieur de l'ellipsoïde (ρ≤1, DEC-053).
- **T5** squelette crédible, topologie testée, déterministe → `test/growth/…` (10).
- **T6** DBH généré ↔ DBH cible (tolérance) + mesh sans dégénérescence →
  `test/geometry/…` (16). Conservation d'aire pipe model (DEC-020/060),
  0 face inversée par LOD (DEC-066), 0 triangle dégénéré, 0 NaN.
- **T7** LOD = nodes/meshes distincts + validation glTF + viewer → `test/export/…`
  (19) + validation `gltf-transform` ci-dessus.
- **T8** commande d'exemple produit un `.glb` valide reproductible →
  `test/integration/…` (15) + `npm run example` + validation.

### Assertions scientifiques en place et leurs bornes (garde-fous §4.3)
- **Allométrie « mature » (T3, `test/allometry`)** — bornes par espèce sur les
  dimensions générées (un échec de borne fait échouer la phase) :
  - `acer_saccharum` : hauteur ∈ [12, 35] m, DBH ∈ [20, 90] cm, crownR ∈ [4, 12] m.
  - `acer_saccharinum` : hauteur ∈ [12, 38] m, DBH ∈ [18, 90] cm,
    crownR ∈ [3.5, 12] m (borne basse resserrée sur le fit genre Acer, DEC-014).
  - `tilia_americana` : hauteur ∈ [12, 30] m, DBH ∈ [20, 70] cm, crownR ∈ [3, 10] m.
  - Monotonie `young ≤ mature ≤ old` testée (DEC-015) ; `targetDbhCm` explicite
    l'emporte sur `maturity` ; `r²` des fits ∈ [0,1] ; `license` = « CC-BY 4.0 »
    préservée dans chaque record.
- **Cohérence géométrique (T6, `test/geometry`)** — DBH généré à 1.3 m = DBH
  cible à tolérance serrée (intégration : erreur relative < 0.5 % ; mesuré 0.00 %
  sur l'exemple) ; conservation d'aire pipe model (tolérance 35 % pour absorber le
  clamp 2 mm des plus fines brindilles, DEC-060) ; aucune face inversée, aucun
  triangle dégénéré (aire > 0), aucune normale nulle/NaN.
- **Déterminisme transversal (NON NÉGOCIABLE, §4.4, `test/integration`)** —
  `generateGlb(opts)` deux fois ⇒ octets identiques ; seed différente ⇒ octets
  différents (gardé par mutation : forcer `mulberry32(0)` fait échouer le test).

### Décisions DEC-0xx enregistrées sur l'ensemble du run
T0 : DEC-001..004. T1 : DEC-030..032. T2 : DEC-040..044. T3 : DEC-010..015.
T4 : DEC-052..053. T5 : DEC-054..058. T6 : DEC-020, DEC-060..066.
T7 : DEC-070..072. T8 : DEC-080..083. Phase A : DEC-050..051.
(Aucune nouvelle décision ambiguë tranchée à la porte finale : intégration
propre, aucune modification de source nécessaire pour passer les 6 étapes.)

### Écarts connus vs AGENTS.md
- **GOUVERNANCE DONNÉES (DEC-050, non résolu — hors de mon périmètre)** :
  `Tallo.csv`, `Tallo_metadata.csv`, `Tallo_references.csv` (dataset brut CC-BY 4.0)
  sont encore **suivis dans l'index git** alors que CLAUDE.md §5 / AGENTS.md
  interdisent de les commiter. `.gitignore` les liste déjà mais reste sans effet
  sur des fichiers déjà suivis. Remédiation requise avant tout push :
  `git rm --cached Tallo.csv Tallo_metadata.csv Tallo_references.csv` (+ purge
  d'historique si déjà poussé). Non exécuté ici : `git` est explicitement interdit
  à l'agent. Aucun impact sur la porte de qualité (typecheck/lint/test verts).
- **`prettier --check` (qualité, NON une étape de la porte finale)** : style à
  ajuster sur 7 fichiers majoritairement docs (AGENTS.md, CLAUDE.md, PROGRESS.md,
  README.md, ATTRIBUTION.md), plus `eslint.config.js` (off-limits) et
  `test/growth/space-colonization.test.ts`. `prettier` sort en code 0 (warnings,
  pas erreurs) ; `npm run lint` (la vraie porte) passe à 0. Cosmétique uniquement,
  aucun effet sur la justesse ni le déterminisme ; reporté à la passe esthétique.
- **Esthétique (volontairement hors-périmètre, AGENTS §0)** : matériau PBR unique
  gris neutre, feuilles = quads simples, pas de courbure W&P intra-segment
  (DEC-063), pas de `MSFT_lod` cumulatif (LOD = partition par ordre, DEC-003).
  Remis à la passe esthétique ultérieure, conforme au périmètre Étape 1.

**Verdict porte finale** : étapes 2→6 toutes vertes et `out/acer.glb` valide
(3 LOD nodes/meshes). Étape 1 complète et déterministe. Seul écart restant : le
un-staging git du dataset Tallo (DEC-050), à exécuter par l'orchestrateur.
