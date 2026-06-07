# AGENTS.md — Arbor, Étape 1 : Cœur procédural ancré

> Ce fichier est destiné à Claude Code utilisé en mode **`ultracode` + Dynamic Workflows** (recherche preview, Claude Code v2.1.154+, Opus 4.8). Il décrit **quoi construire**, **dans quel ordre**, et **comment l'exécuter de façon agentique** avec un minimum de supervision humaine. Le dépôt est vide au départ : tu pars de zéro. Sauf pour les données de Tallo
---

## 0. Contexte du projet

**Arbor** est un générateur procédural d'arbres et de végétation 3D, **ancré dans des datasets scientifiques** plutôt que dans des paramètres artistiques. Stack cible : **TypeScript + WebGPU + glTF 2.0**.

L'Étape 1 livre un **moteur hybride** :

- **Space Colonization** (Runions, Lane & Prusinkiewicz 2007) comme moteur de croissance du squelette (topologie des branches dans l'espace via compétition pour des points d'attraction).
- **Paramétrage type Weber & Penn** (1995) pour l'habillage géométrique fin (taper, courbure, rayons, feuilles).
- **Lois allométriques dérivées de Tallo** (Jucker et al. 2022, CC-BY 4.0) pour remplacer les paramètres artistiques : `hauteur ↔ DBH ↔ rayon de couronne`, par genre/biome.
- **Représentation interne multi-échelle inspirée du MTG d'OpenAlea**, qui sert aussi de base au LOD et à l'**export glTF par niveau**.

Le principe directeur : **séparer le *quoi* du *comment*.** L'allométrie + l'espèce déterminent les dimensions cibles (le *quoi*) ; Space Colonization + Weber & Penn produisent la géométrie (le *comment*).

**Critère de succès de l'Étape 1 = la justesse du *modèle*, pas le rendu.** Ce qui compte ici : (1) le code est fonctionnel et déterministe ; (2) la géométrie est *scientifiquement crédible* — dimensions ancrées sur Tallo, croissance fidèle à Runions 2007, rayons cohérents avec le DBH via le pipe model. La beauté du rendu (matériaux PBR soignés, éclairage, textures de feuillage, post-traitement) est **explicitement remise à une passe ultérieure** et ne doit consommer aucun effort des sous-agents dans cette étape.

### Hors-périmètre pour l'Étape 1 (ne PAS implémenter maintenant)

- **Esthétique / qualité de rendu** : matériaux PBR élaborés, éclairage, textures/atlas de feuillage réalistes, ambient occlusion, post-traitement, viewer soigné → passe esthétique ultérieure. En Étape 1, les matériaux restent des placeholders neutres ; les feuilles sont des quads simples ; seul compte que le mesh soit *correct* et *valide*.
- Inverse procedural / reconstruction depuis nuages de points (AdTree, TreeQSM) → Étape 2.
- Approches neuronales (DeepTree, Tree-D Fusion, transformers) → Étape 3.
- FSPM physiques complets (MAESPA, RATP), transport hydraulique, biomécanique dynamique.
- NeRF / Gaussian splatting.
- Écosystèmes multi-arbres / forêts (Synthetic Silviculture).

**Seuil de fin d'Étape 1 :** Arbor génère un arbre *statistiquement plausible et scientifiquement cohérent* pour une espèce/contexte donné, exporté en glTF avec LOD, de façon déterministe. On passe à l'Étape 2 le jour où on veut caler Arbor sur un arbre réel *spécifique* mesuré.

---

## 1. Le pipeline cible (vue d'ensemble)

```
Espèce + âge/contexte
  → coefficients allométriques (régression offline sur Tallo, table embarquée)
  → dimensions cibles (H, DBH, rayon de couronne)
  → enveloppe de couronne (forme + volume)
  → distribution de points d'attraction dans l'enveloppe
  → Space Colonization fait croître le squelette (graphe multi-échelle / MTG-like)
  → habillage géométrique (taper via pipe model dérivé du DBH, courbure, feuilles)
  → maillage par échelle
  → export glTF 2.0 multi-LOD
```

Deux notes scientifiques à respecter dans l'implémentation :

1. **Tallo fournit les dimensions externes, pas la topologie de branchement.** Les angles et patterns de ramification viennent de Space Colonization + priors par espèce, pas des données.
2. **Le pipe model de Shinozaki** (section de bois ∝ masse foliaire desservie) ferme la boucle entre le DBH cible et les rayons de chaque segment du squelette. C'est lui qui assure la cohérence entre « DBH mesuré » et « géométrie générée ».

---

## 2. Architecture du dépôt à créer

Crée cette structure (monorepo léger, un seul package pour l'Étape 1 ; on pourra scinder plus tard) :

```
arbor/
├── AGENTS.md                  # ce fichier
├── CLAUDE.md                  # conventions de travail agent (créé à la tâche T0)
├── PROGRESS.md                # journal d'avancement (créé à T0, mis à jour en continu)
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── README.md
├── data/
│   └── allometry/             # tables de coefficients embarquées (JSON), issues de la passe offline
├── scripts/
│   └── fit-allometry.ts       # passe OFFLINE de régression sur Tallo → data/allometry/*.json
├── src/
│   ├── core/
│   │   ├── mtg/               # représentation multi-échelle (MTG-like)
│   │   ├── math/              # vec3, RNG seedé, géométrie
│   │   └── types.ts
│   ├── allometry/             # lecture des tables, calcul des dimensions cibles
│   ├── envelope/              # génération d'enveloppe de couronne + échantillonnage de points
│   ├── growth/                # Space Colonization
│   ├── geometry/              # pipe model, taper, courbure, génération de feuilles, meshing
│   ├── export/                # sérialisation glTF 2.0 multi-LOD
│   └── index.ts               # API publique
├── examples/
│   └── generate-acer.ts       # exemple de bout en bout
└── test/
    └── ...                    # tests par module
```

### Espèces MVP (depuis la recherche, sourçables dans Tallo)

- *Acer saccharum* (érable à sucre)
- *Acer saccharinum* (érable argenté)
- *Tilia americana* (tilleul d'Amérique)

Feuillus tempérés uniquement pour l'Étape 1.

---

## 3. Découpage en tâches (ordre d'exécution agentique)

Chaque tâche est une **unité de PR** : un objectif clair, un critère de complétion vérifiable par des tests. Travaille les tâches **dans l'ordre**, une branche par tâche.

### T0 — Bootstrap & conventions
- Initialiser le dépôt : `package.json` (ESM, TypeScript strict), `tsconfig.json`, Vitest, ESLint/Prettier.
- Créer `CLAUDE.md` (conventions de code, voir §5) et `PROGRESS.md` (journal).
- Mettre en place CI minimale (typecheck + tests).
- **Done quand :** `npm test`, `npm run typecheck`, `npm run lint` passent sur un squelette vide.

### T1 — Noyau math & RNG seedé
- `vec3`, opérations géométriques de base, **RNG déterministe seedé** (Mulberry32 ou PCG). **Tout doit être reproductible à partir d'une seed.**
- **Done quand :** mêmes seed + params ⇒ mêmes sorties (test de déterminisme).

### T2 — Représentation MTG-like multi-échelle
- Implémenter un graphe multi-échelle inspiré du MTG : échelles `Plant → Axis → GrowthUnit → Internode`, reliées par décomposition.
- API : créer/parcourir/annoter des nœuds à une échelle donnée ; relations parent/enfant intra-échelle et décomposition inter-échelle.
- **Done quand :** on peut construire un petit arbre à la main, le parcourir par échelle, et l'inspecter. Tests de traversée.
- **Pourquoi multi-échelle :** le LOD et l'export glTF par niveau en découlent directement (LOD0 = axe principal, LOD1 = branches d'ordre 1-2, LOD2 = rameaux + feuilles).

### T3 — Allométrie (offline + runtime)
- `scripts/fit-allometry.ts` : passe **offline** qui lit Tallo (téléchargé séparément, NE PAS commiter le dataset brut), filtre par genre/espèce/biome, ajuste les régressions `H = a·DBH^b` (et DBH↔rayon de couronne), et écrit `data/allometry/<taxon>.json` (coefficients `a`, `b`, variance, n).
- Module runtime `src/allometry/` : charge la table, expose `getTargetDimensions(species, ageOrContext) → { height, dbh, crownRadius, trunkHeight }`.
- **Done quand :** pour les 3 espèces MVP, on obtient des dimensions dans des plages réalistes, et les régressions sont testées contre des valeurs de référence.
- ⚠️ **Garde-fou data :** Tallo est CC-BY 4.0 → conserver l'attribution. Ne pas requêter le dataset au runtime ; n'embarquer que les coefficients.

### T4 — Enveloppe de couronne + échantillonnage
- Générer une enveloppe de couronne paramétrique (ellipsoïde / forme par espèce) à partir des dimensions cibles.
- Échantillonner N points d'attraction dans l'enveloppe (densité contrôlable, distribution Poisson-disk ou uniforme seedée).
- **Done quand :** visualisable (dump de points), densité et forme contrôlables, déterministe.

### T5 — Space Colonization (moteur de croissance)
- Implémenter l'algorithme (Runions 2007) : paramètres `influenceRadius`, `killDistance`, `growthStep`. Le squelette croît du tronc vers les points d'attraction ; suppression des points atteints.
- Sortie = squelette inscrit dans la **structure MTG-like** (T2), avec ordres de branches.
- **Done quand :** un squelette crédible remplit l'enveloppe ; pseudo-code de référence respecté ; déterministe ; tests sur topologie (nb de branches, profondeur).

### T6 — Géométrie : pipe model, taper, courbure, feuilles
- **Pipe model (Shinozaki)** : dériver le rayon de chaque segment de sorte que la section au-dessus d'un nœud ∝ masse foliaire desservie, calibré pour atteindre le **DBH cible** à la base.
- Taper, courbure des segments (emprunt Weber & Penn), génération de feuilles le long des rameaux terminaux.
- Meshing : cylindres généralisés pour les branches, cartes/quads pour les feuilles.
- **Done quand :** le DBH généré à 1,3 m correspond au DBH cible (tolérance testée) ; mesh sans dégénérescence.

### T7 — Export glTF 2.0 multi-LOD
- Sérialiser en glTF 2.0. **Export par échelle** : un niveau de mesh par échelle MTG → mappé sur LOD0/1/2.
- **Done quand :** le glTF s'ouvre dans un viewer standard ; les LOD sont des nodes/meshes distincts ; validation glTF passe.

### T8 — Exemple de bout en bout + API publique
- `examples/generate-acer.ts` : `Acer saccharum` mature tempéré → glTF multi-LOD, depuis la seule donnée espèce+contexte.
- Geler l'API publique dans `src/index.ts`.
- **Done quand :** la commande d'exemple produit un `.glb`/`.gltf` valide de façon reproductible.

---

## 4. Exécution agentique avec `ultracode` + Dynamic Workflows (workflow unique, full auto)

> Objectif : exécuter **toute l'Étape 1 d'un seul coup**, sans supervision humaine intermédiaire. Claude Code écrit un workflow unique (script JS orchestrant des sous-agents en parallèle) qui couvre T1→T8, et l'humain ne valide qu'**une seule fois, à la fin**, sur le glTF produit.

### 4.0 Contrainte structurante (et choix assumé)

Un Dynamic Workflow **ne peut pas demander d'input utilisateur en cours d'exécution** : les résultats intermédiaires vivent dans des variables de script, hors du contexte de conversation. Le seul point de validation possible est donc **après la fin du run**.

→ **Choix assumé pour Arbor : full auto.** On lance un workflow unique T1→T8. Pas de checkpoint intermédiaire sur l'allométrie ni sur les squelettes : la géométrie (T6) sera construite par-dessus l'allométrie (T3) et la croissance (T5) sans validation humaine entre les deux. Si le résultat final ne convient pas, on corrige les specs de `AGENTS.md` et on **relance le workflow** (il est rejouable). C'est plus rapide et sans friction ; le prix est qu'une erreur en amont (p.ex. allométrie irréaliste) ne sera visible qu'à la fin. Pour absorber ce risque, le workflow **doit intégrer ses propres garde-fous automatiques** (revue adversariale + tests, §4.3) à la place des checkpoints humains.

### 4.1 Bootstrap d'abord (hors workflow)

Fais **T0 en turn-by-turn normal** (trop petit pour un fan-out) : init du dépôt, `package.json`/`tsconfig`/Vitest/lint, `CLAUDE.md` + `PROGRESS.md`, CI minimale. Vérifie que la porte de qualité (§4.4) passe sur le squelette vide. Ensuite seulement, lance le workflow unique.

### 4.2 Lancer le workflow unique

```
/effort ultracode
```

Puis colle le prompt complet de **`LAUNCH_PROMPT.md`** (fichier compagnon dans le dépôt). Ce prompt est la version maîtresse, durcie sur les exigences scientifiques ; ne le duplique pas ici pour éviter la dérive entre les deux fichiers. En résumé, il demande un workflow unique structuré ainsi :

- **Phase A (parallèle)** : T1 core/math+RNG, T2 core/mtg, T3 allometry — modules indépendants.
- **Phase B (séquentielle, dépend de A)** : T4 enveloppe → T5 Space Colonization → T6 géométrie/pipe model.
- **Phase C (dépend de B)** : T7 export glTF multi-LOD, T8 exemple bout-en-bout + gel d'API.

avec, pour chaque module, des sous-agents vérificateurs distincts des implémenteurs, des tests écrits AVANT le code, et la priorité explicite sur la **justesse scientifique du modèle plutôt que l'esthétique**.

Notes d'exécution importantes (issues de la doc) :
- **Approuve le plan de phases** que Claude Code affiche avant le lancement. Comme c'est un run long et full-auto, lis bien le plan ; « Once » suffit.
- Les sous-agents tournent toujours en `acceptEdits` ; **ajoute à l'allowlist AVANT de lancer** toutes les commandes dont ils auront besoin (`npm`, `tsc`, `vitest`, `git`, et l'éventuel viewer/validateur glTF) — sinon un prompt shell en plein run bloquera l'autonomie recherchée.
- **Surveille via `/workflows`** (tokens, agents, temps). Tu peux mettre en pause/reprendre dans la même session sans perdre le travail des agents déjà terminés.
- **Coût :** un workflow full T1→T8 consomme beaucoup de tokens. **Calibre d'abord** en lançant sur une tranche réduite (p.ex. la seule Phase A) pour estimer le coût avant de viser tout l'Étape 1. Reviens à `/effort high` après le run.
- **Sauvegarde le workflow** (`/workflows` → `s`) dans `.claude/workflows/` du repo une fois qu'il produit ce que tu veux, pour le rejouer (utile vu qu'en full auto la stratégie est « relancer plutôt que corriger à la main »).

### 4.3 Garde-fous automatiques (remplacent les checkpoints humains)

Puisqu'il n'y a aucune validation humaine avant la fin, le workflow doit s'auto-contrôler :
- **Revue adversariale obligatoire** : pour chaque module, au moins un sous-agent vérificateur indépendant des implémenteurs, qui valide contre les critères « Done quand » et signale tout écart dans `PROGRESS.md`.
- **Assertions botaniques sur l'allométrie (T3)** : comme le checkpoint humain saute, ajoute des tests qui bornent les dimensions générées dans des plages réalistes par espèce (hauteur, DBH, rayon de couronne) — un échec de borne fait échouer la phase plutôt que de propager une erreur jusqu'au glTF.
- **Assertions de cohérence géométrique (T6)** : le DBH généré à 1,3 m doit correspondre au DBH cible (tolérance testée) ; mesh sans dégénérescence.
- **Rapport de décisions** : en fin de run, le workflow liste toutes les décisions ambiguës prises en autonomie, pour ta revue finale.

### 4.4 Porte de qualité (fin de chaque phase interne et avant de conclure le run)

```
npm run typecheck   # TypeScript strict, zéro erreur
npm run lint        # zéro erreur
npm test            # tous les tests passent
```

Inclure un **test de déterminisme** transversal : même seed + mêmes params ⇒ sortie identique. Non négociable pour un générateur procédural.

### 4.5 Validation humaine : un seul point, à la fin

- **Fin du run — checkpoint unique** : ouvrir le glTF multi-LOD dans un viewer, vérifier le réalisme botanique (dimensions, silhouette, ramification, LOD), et lire le **rapport de décisions hors-specs**.
- Si insatisfaisant : ajuster les specs concernées dans `AGENTS.md` (ou les bornes des assertions §4.3) et **relancer le workflow** plutôt que patcher à la main.

### 4.6 Discipline de versioning

- Une **branche pour le run** (`etape1-full`), commits atomiques conventionnels (`feat:`, `test:`…), une PR finale avec résumé + critères « Done quand » atteints + rapport de décisions.
- **Si un sous-agent boucle > 2 fois** sur un test qui échoue : isoler dans un test minimal, journaliser l'hypothèse dans `PROGRESS.md`, choisir l'option par défaut la plus raisonnable et continuer (pas d'humain à solliciter en cours de run).

---

## 5. Conventions de code (à reprendre dans CLAUDE.md)

- **TypeScript strict** (`strict: true`, pas de `any` implicite), ESM, Node ≥ 20.
- **Déterminisme** : aucune source d'aléa non seedée. Toute fonction stochastique prend une seed/RNG en paramètre.
- **Pureté** : la logique de génération est pure et testable ; les effets de bord (I/O, fichiers) isolés dans `scripts/` et `export/`.
- **Nommage** : domaine botanique explicite (`crownRadius`, `internode`, `branchOrder`), pas d'abréviations obscures.
- **Tests** : Vitest, un fichier de test par module, couverture des critères « Done quand ».
- **Pas de dataset brut commité** : seuls les coefficients dérivés (`data/allometry/*.json`) entrent dans le dépôt. Attribution Tallo (CC-BY 4.0) conservée.
- **Commits** : conventionnels (`feat:`, `test:`, `refactor:`…), atomiques, une tâche = une branche/PR.

---

## 6. Références (issues de la recherche approfondie)

- **Space Colonization** — Runions, Lane & Prusinkiewicz (2007), *Modeling Trees with a Space Colonization Algorithm*, Eurographics Workshop on Natural Phenomena. DOI 10.2312/NPH/NPH07/063-070.
- **Weber & Penn** — Weber & Penn (1995), *Creation and Rendering of Realistic Trees*, SIGGRAPH 1995.
- **Tallo (allométrie)** — Jucker et al. (2022), *Tallo: A global tree allometry and crown architecture database*, Global Change Biology 28(17):5254-5268. DOI 10.1111/gcb.16302. Données : Zenodo DOI 10.5281/zenodo.6637599, **CC-BY 4.0**. 498 838 arbres, 61 856 sites, 5 163 espèces.
- **MTG** — Godin & Caraglio (1998), *A multiscale model of plant topological structures*, J. Theoretical Biology 191:1-46. Implémentation de référence : `openalea.mtg` (Python, schéma conceptuel uniquement pour Arbor).
- **Pipe model** — principe de Shinozaki et al. (1964) : section de bois ∝ masse foliaire desservie.

---

## 7. Définition de « Étape 1 terminée »

- [ ] WF-0 (T0, turn-by-turn) + workflow unique T1→T8 (full auto) complétés, porte de qualité verte.
- [ ] Les 3 espèces MVP (*Acer saccharum*, *Acer saccharinum*, *Tilia americana*) génèrent un arbre plausible depuis `espèce + contexte` seuls.
- [ ] DBH généré cohérent avec le DBH cible allométrique (test).
- [ ] Export glTF 2.0 multi-LOD valide et ouvrable dans un viewer.
- [ ] Génération entièrement déterministe (seed).
- [ ] `PROGRESS.md` reflète l'historique des décisions ; le checkpoint unique de fin de run (glTF + rapport de décisions) validé.

Une fois cochée, ouvrir l'Étape 2 (inverse procedural / reconstruction sur arbres réels via AdTree / TreeQSM).