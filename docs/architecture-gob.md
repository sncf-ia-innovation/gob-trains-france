# Architecture Technique — Global Optical Backbone (`gob.uixninja.com`) & Adaptation SNCF (`index-trains.js`)

Ce document décrit de manière exhaustive l'architecture interne de l'application **Global Optical Backbone** (`gob.uixninja.com`, bundle original `index-DTLCJOtM.js`) ainsi que son adaptation ferroviaire **Global Rail Backbone — Atlas 3D des Lignes & Trains en France** (`index-trains.js`) au sein du projet `gob-trains-france`.

---

## 1. Vue d'ensemble de l'architecture GOB (`gob.uixninja.com`) et de son adaptation SNCF (`index-trains.js`)

### 1.1 Organisation des fichiers (`mirror-original/` et `public/assets/`)

Le dépôt sépare strictement le miroir de référence immuable de l'application originale (`mirror-original/`) et les ressources publiques servies et adaptées pour le réseau ferroviaire français (`public/`) :

```text
gob-trains-france/
├── mirror-original/                         # Miroir intégral de gob.uixninja.com (référence intacte)
│   ├── index.html                           # Point d'entrée HTML original
│   ├── assets/
│   │   ├── index-DTLCJOtM.js                # Bundle ES module original (Three.js + React 18 + Shaders GLSL)
│   │   ├── index-BnN7Hcyk.css               # Feuille de style originale (design system sombre & HUD)
│   │   ├── dm-sans-latin-opsz-normal-Bf69Tn_J.woff2
│   │   └── dm-sans-latin-ext-opsz-normal-oos9povj.woff2
│   └── data/
│       ├── land-mesh.bin                    # Maillage triangulé des terres émergées (3 437 196 octets)
│       ├── lakes-mesh.bin                   # Maillage triangulé des grands lacs (487 004 octets)
│       ├── country-borders.bin              # Segments 3D des frontières internationales (273 344 octets)
│       ├── admin1-borders.bin               # Segments 3D des frontières régionales / admin-1 (287 064 octets)
│       ├── rivers-lines.bin                 # Segments 3D et rangs des cours d'eau (540 576 octets)
│       ├── cables.json                      # Topologie et géométrie des câbles optiques
│       ├── cities.json                      # Métropoles et nœuds d'interconnexion (IXP)
│       └── graph.json                       # Graphe topologique de routage (nodes + edges)
├── public/                                  # Application web servie par server.mjs
│   ├── index.html                           # Point d'entrée SNCF (charge app-trains-patch.js, index-trains.js, trains-hud-overlay.js)
│   ├── assets/
│   │   ├── index-trains.js                  # Bundle adapté SNCF (caméra France, GOBB, scénarios LGV, hooks window)
│   │   ├── index-DTLCJOtM.js                # Copie locale de secours du bundle original (data-fallback-bundle)
│   │   ├── index-BnN7Hcyk.css               # Styles de base du HUD et du canvas WebGL
│   │   ├── dm-sans-latin-opsz-normal-Bf69Tn_J.woff2
│   │   └── dm-sans-latin-ext-opsz-normal-oos9povj.woff2
│   └── data/                                # Données ferroviaires SNCF remplaçant ou complétant mirror-original/data/
│       ├── cables.json                      # Lignes LGV ("subsea") et Réseau Classique RFN ("terrestrial")
│       ├── cities.json                      # Grandes Gares et Hubs SNCF
│       ├── graph.json                       # Graphe topologique ferroviaire pour le routage Dijkstra
│       ├── railway-lines-france.json        # GeoJSON enrichi des axes ferroviaires français
│       ├── trains-schedule.json             # Sillons horaires et circulation temps réel / théorique
│       └── globe/                           # Maillages binaires haute précision centrés sur la France / Europe
├── src/                                     # Modules d'extension temps réel et surcouche UI SNCF
│   ├── app-trains-patch.js                  # Intercepteurs pré-bundle et configuration globale
│   ├── globe-france-overlay.js              # Surcouche 3D France et contrôle caméra dédié
│   ├── train-position-engine.js             # Moteur d'interpolation spatio-temporelle des rames en circulation
│   ├── trains-hud-overlay.js                # Panneau HUD SNCF (régularité AQST, sillons actifs, filtres LGV/TER)
│   └── trains-custom.css                    # Thème et composants additionnels SNCF
└── server.mjs                               # Serveur HTTP Node.js avec chaîne de fallback disque/mémoire et proxy Open Data SNCF
```

Le serveur HTTP (`server.mjs`) résout les requêtes `/assets/*` et `/data/*` avec une chaîne de repli déterministe :
1. Recherche prioritaire dans `public/assets/` ou `public/data/` (et `public/data/globe/` pour les `.bin`, avec table d'alias bidirectionnelle `land.bin <-> land-mesh.bin`, `lake.bin <-> lakes-mesh.bin`, `river.bin <-> rivers-lines.bin`, `borders.bin <-> country-borders.bin`, `admin1.bin <-> admin1-borders.bin`).
2. Repli automatique sur `mirror-original/assets/` et `mirror-original/data/` si le fichier n'est pas surchargé dans `public/`.
3. Pour `/assets/index-trains.js`, repli de sécurité vers `/assets/index-DTLCJOtM.js` si `index-trains.js` est absent.

---

### 1.2 Pipeline de rendu WebGL / Three.js (`eh` Globe Controller) et interface React HUD (`yh`)

L'architecture cliente repose sur deux sous-systèmes couplés au sein du même bundle ES module :

#### A. Le contrôleur WebGL / Three.js (`eh` — Globe Controller)
La classe `eh` encapsule l'intégralité de la scène 3D Three.js, le cycle de vie du `WebGLRenderer`, la caméra orbitale sphérique, les shaders GLSL personnalisés et les géométries GPU :

- **Scène et Caméra** :
  - `this.scene` (`THREE.Scene`) et `this.camera` (`THREE.PerspectiveCamera`, FOV `36°`, plans de coupe `0.05` à `20`).
  - `this.renderer` (`THREE.WebGLRenderer`) configuré avec `antialias: true`, `powerPreference: "high-performance"`, `toneMapping: THREE.ACESFilmicToneMapping`, et un ratio de pixels borné (`Math.min(window.devicePixelRatio, 2)`).
  - `this.globeGroup` (`THREE.Group`) regroupant les couches géographiques concentriques autour de la sphère unité (`Um = 1`).
- **Couches de rendu et matériaux GLSL (`ShaderMaterial`)** :
  1. **Sphère océanique et halo atmosphérique (`earthMat` / `km`)** : sphère de base de rayon `Um = 1` avec éclairage de bord (Fresnel atmosphérique) et grille lat/lon procédurale.
  2. **Maillage des terres émergées (`landMat` / `Tm`)** : maillage triangulé (`land-mesh.bin`, rayon `~1.0005`) avec hachures topographiques écran, éclairage rasant et — dans `index-trains.js` — mise en lumière sélective du territoire français.
  3. **Maillage des lacs (`lakes-mesh.bin`)** : rendu en découpe sombre au-dessus des terres émergées pour restituer les grands plans d'eau continentaux.
  4. **Frontières nationales (`borderMat`) et régionales (`admin1Mat`)** : primitives `THREE.LineSegments` alimentées par `country-borders.bin` et `admin1-borders.bin`, modulées par la distance caméra et la proximité du pointeur.
  5. **Hydrographie (`riverMat`)** : primitives `THREE.LineSegments` issues de `rivers-lines.bin` avec attribut `aRank` (`1..6`) contrôlant l'apparition progressive des affluents au zoom.
  6. **Réseau global de lignes (`webMat` / `Bm`)** : faisceau de toutes les polylignes du réseau (`cables.json`) avec propagation d'impulsions lumineuses (`aArc`, `aTotalArc`, `aKind`, `aSeed`, `a CableIndex`).
  7. **Rubans de route active et corridors (`ribbonMat`)** : géométrie extrudée sur la sphère pour mettre en évidence l'itinéraire calculé par Dijkstra ou les corridors d'un scénario de perturbation.
  8. **Sommets des gares/villes (`cityMat`) et points d'atterrissement/bifurcations (`landingMat`)** : nuages de points (`THREE.Points`) et ancres projetées en coordonnées écran (`project(this.camera)`) pour l'affichage des marqueurs HTML/SVG du HUD.
- **Boucle d'animation (`animate`)** :
  - Amortissement exponentiel (`damp`) entre la pose courante `(currentLat, currentLon, currentDist)` et la cible `(targetLat, targetLon, targetDist)`.
  - Mise à jour des uniformes temporels (`uTime`), de la position caméra (`uCameraPos`), de la cible pointeur NDC (`uPointerNdc`, `uPointerWorld`) et synchronisation des étiquettes DOM des villes visibles sur l'hémisphère avant.

#### B. L'interface React 18 HUD (`yh` — Application Root Component)
Le composant racine React `yh` orchestre le chargement asynchrone des données, l'état métier et les panneaux superposés au canvas WebGL :

- **Chargement parallèle initial (`Promise.all`)** :
  - Récupération simultanée des 5 fichiers binaires (`land-mesh.bin`, `lakes-mesh.bin`, `country-borders.bin`, `admin1-borders.bin`, `rivers-lines.bin`) en `ArrayBuffer` et des 3 fichiers JSON (`cables.json`, `cities.json`, `graph.json`).
  - Injection des buffers binaires dans le contrôleur 3D via `globe.setBaseGeometry(...)` et construction des structures d'indexation spatiale et du graphe via `globe.setNetworkData(...)`.
- **Panneaux et contrôles HUD** :
  - Sélecteur d'itinéraire Origine (`fromCityId`) $\leftrightarrow$ Destination (`toCityId`) avec presets rapides, inversion et calcul en temps réel du chemin optimal et du chemin de secours (reroutage).
  - Jauge et décomposition de la latence / durée de parcours, distance cumulée en kilomètres, nombre de segments et liste détaillée des tronçons empruntés.
  - Sélecteur de scénarios (`scenarioId`) permettant de simuler ou d'inspecter des corridors stratégiques.
  - Contrôles de caméra (zoom `+`/`-`, réinitialisation de la vue, bascule des calques géographiques).

---

### 1.3 Convention de projection sphérique `(lat, lon) <-> (x, y, z)`

Toutes les coordonnées géographiques `(lat, lon)` exprimées en degrés décimaux (`lat` $\in [-90^\circ, +90^\circ]$, `lon` $\in [-180^\circ, +180^\circ]$) sont projetées sur une sphère de rayon nominal `Um = 1` dans le repère cartésien droit de Three.js ($Y$ vers le pôle Nord) :

#### Formules directes : `(lat, lon, R = Um) -> (x, y, z)` (fonction `Jm` / `latLonToVec3`)
Avec les constantes de conversion `Vm = Math.PI / 180` et `Hm = 180 / Math.PI`, et le rayon de la sphère `Um = 1` :

$$\phi = (\text{lon} + 180) \times \frac{\pi}{180}$$

$$\theta = (90 - \text{lat}) \times \frac{\pi}{180}$$

$$\begin{cases}
x = -R \cdot \sin(\theta) \cdot \cos(\phi) \\
y = R \cdot \cos(\theta) \\
z = R \cdot \sin(\theta) \cdot \sin(\phi)
\end{cases}$$

Implémentation exacte dans le bundle (`Jm`) :
```js
var Vm = Math.PI / 180,
    Hm = 180 / Math.PI,
    Um = 1;

function Jm(lat, lon, R = Um, out = new THREE.Vector3()) {
  let phi = (lon + 180) * Vm,
      theta = (90 - lat) * Vm;
  return out.set(
    -R * Math.sin(theta) * Math.cos(phi),
     R * Math.cos(theta),
     R * Math.sin(theta) * Math.sin(phi)
  );
}
```

#### Formules inverses : `(x, y, z) -> (lat, lon)` (fonction `Ym` / `vec3ToLatLon`)
À partir d'un vecteur 3D $\vec{v} = (x, y, z)$ de norme $\|\vec{v}\|$ :

$$\hat{v} = \frac{\vec{v}}{\|\vec{v}\|}, \quad \text{lat} = \arcsin(\text{clamp}(\hat{v}_y, -1, 1)) \times \frac{180}{\pi}$$

$$\text{lon} = \text{atan2}(\hat{v}_z, -\hat{v}_x) \times \frac{180}{\pi} - 180 \quad (\text{normalisé dans } [-180^\circ, +180^\circ])$$

Implémentation exacte dans le bundle (`Ym`) :
```js
function Ym(vec) {
  let invLen = 1 / (vec.length() || 1),
      ny = vec.y * invLen,
      lat = Math.asin(THREE.MathUtils.clamp(ny, -1, 1)) * Hm,
      lon = Math.atan2(vec.z * invLen, -vec.x * invLen) * Hm - 180;
  for (; lon < -180;) lon += 360;
  for (; lon > 180;) lon -= 360;
  return { lat, lon };
}
```

> **Conséquence géométrique importante** : tous les fichiers binaires `.bin` stockent directement des coordonnées cartésiennes 3D `(x, y, z)` pré-projetées sur la sphère de rayon `Um = 1` selon cette convention exacte.

---

## 2. Format binaire exact des 5 fichiers `.bin` et décodage `GOBB` / `setBaseGeometry`

Tous les nombres multi-octets (`Uint32`, `Float32`) des fichiers `.bin` sont encodés en **Little-Endian** (format natif des vues `TypedArray` sur architectures x86_64 et ARM64 / Apple Silicon).

### 2.1 Tableau récapitulatif des 5 fichiers `.bin`

| Fichier (`mirror-original/data/`) | Alias (`server.mjs`) | Taille exacte (octets) | En-tête (Header) | Sommets (`vertexCount`) | Primitives (`indexCount` / segments) | Stride par sommet | Primitive Three.js |
| :--- | :--- | ---: | :--- | ---: | ---: | :--- | :--- |
| `land-mesh.bin` | `land.bin` | `3 437 196` | 8 octets : `Uint32[2]` `[u, d]` | `104 581` sommets | `440 973` indices (`146 991` triangles) | 12 octets (`pos`) + 4 octets (intermédiaire) = 16 octets/sommet avant `index` | `THREE.Mesh` (indexé) |
| `lakes-mesh.bin` | `lake.bin` | `487 004` | 8 octets : `Uint32[2]` `[C, w]` | `19 365` sommets | `63 654` indices (`21 218` triangles) | 12 octets (`3 x Float32`) | `THREE.Mesh` (indexé) |
| `country-borders.bin` | `borders.bin` | `273 344` | Aucun (0 octet) | `17 084` sommets | `8 542` segments (paires de sommets) | 16 octets (`4 x Float32` : `x, y, z, pad`) | `THREE.LineSegments` |
| `admin1-borders.bin` | `admin1.bin` | `287 064` | Aucun (0 octet) | `23 922` sommets | `11 961` segments (paires de sommets) | 12 octets (`3 x Float32` : `x, y, z`) | `THREE.LineSegments` |
| `rivers-lines.bin` | `river.bin` | `540 576` | Aucun (0 octet) | `33 786` sommets | `16 893` segments (paires de sommets) | 16 octets (`4 x Float32` : `x, y, z, aRank`) | `THREE.LineSegments` |

---

### 2.2 Layout octet par octet (Little-Endian) de chaque fichier

#### 1. `land-mesh.bin` (`3 437 196` octets)
Maillage triangulé des continents et îles. Le buffer `n` comporte un en-tête de 8 octets suivi des positions 3D, d'un bloc d'attributs intermédiaire de `u * 4` octets (`1 Float32` ou `Uint32` par sommet, réservé aux métadonnées côtières/UV), puis du tableau d'indices de triangles :

| Offset (octets) | Taille (octets) | Vue TypedArray dans `setBaseGeometry` | Contenu & Description |
| :--- | ---: | :--- | :--- |
| `0` | `4` | `new Uint32Array(n, 0, 2)[0]` (`u`) | `vertexCount = 104 581` sommets |
| `4` | `4` | `new Uint32Array(n, 0, 2)[1]` (`d`) | `indexCount = 440 973` indices (`146 991` triangles) |
| `8` | `1 254 972` (`u * 12`) | `new Float32Array(n, 8, u * 3)` | Attribut `position` : triplets `(x, y, z)` sur la sphère unité |
| `1 254 980` (`8 + u * 12`) | `418 324` (`u * 4`) | *(bloc intermédiaire ignoré au décodage)* | `104 581 * 4` octets (données par sommet additionnelles) |
| `1 673 304` (`8 + u * 16`) | `1 763 892` (`d * 4`) | `new Uint32Array(n, 8 + u * 16, d)` | Buffer `index` : triplets d'indices `(i0, i1, i2)` |
| **Total** | **`3 437 196`** | $8 + 104\,581 \times 16 + 440\,973 \times 4 = 3\,437\,196$ | |

#### 2. `lakes-mesh.bin` (`487 004` octets)
Maillage triangulé des grands lacs mondiaux et européens. Contrairement à `land-mesh.bin`, le tableau d'indices commence immédiatement après les positions (`8 + C * 12`) sans bloc intermédiaire :

| Offset (octets) | Taille (octets) | Vue TypedArray dans `setBaseGeometry` | Contenu & Description |
| :--- | ---: | :--- | :--- |
| `0` | `4` | `new Uint32Array(i, 0, 2)[0]` (`C`) | `vertexCount = 19 365` sommets |
| `4` | `4` | `new Uint32Array(i, 0, 2)[1]` (`w`) | `indexCount = 63 654` indices (`21 218` triangles) |
| `8` | `232 380` (`C * 12`) | `new Float32Array(i, 8, C * 3)` | Attribut `position` : triplets `(x, y, z)` |
| `232 388` (`8 + C * 12`) | `254 616` (`w * 4`) | `new Uint32Array(i, 8 + C * 12, w)` | Buffer `index` : triplets d'indices `(i0, i1, i2)` |
| **Total** | **`487 004`** | $8 + 19\,365 \times 12 + 63\,654 \times 4 = 487\,004$ | |

#### 3. `country-borders.bin` (`273 344` octets)
Segments de frontières internationales stockés sans en-tête sous forme de quadruplets `Float32` `(x, y, z, pad)` avec un stride de 4 floats (16 octets par sommet) :

| Offset (octets) | Taille (octets) | Vue TypedArray & Transformation | Contenu & Description |
| :--- | ---: | :--- | :--- |
| `0` | `273 344` | `S = new Float32Array(r)` (`68 336` floats) | `x = S.length / 4 = 17 084` sommets (`8 542` segments de 2 sommets) |
| *Conversion CPU* | `205 008` (en RAM) | `E = new Float32Array(x * 3)` (`51 252` floats) | Boucle `for (let e = 0; e < x; e++)` copiant `(S[4*e], S[4*e+1], S[4*e+2])` dans `E[3*e .. 3*e+2]` pour l'attribut `position` de `THREE.LineSegments` |

#### 4. `admin1-borders.bin` (`287 064` octets)
Segments de frontières administratives de niveau 1 (régions, États, Länder) stockés sans en-tête directement en triplets `Float32` `(x, y, z)` (stride = 3 floats / 12 octets) :

| Offset (octets) | Taille (octets) | Vue TypedArray dans `setBaseGeometry` | Contenu & Description |
| :--- | ---: | :--- | :--- |
| `0` | `287 064` | `T = new Float32Array(a)` (`71 766` floats) | `23 922` sommets (`11 961` segments de 2 sommets), passés directement à `new THREE.BufferAttribute(T, 3)` sur `THREE.LineSegments` |

#### 5. `rivers-lines.bin` (`540 576` octets)
Segments hydrographiques stockés sans en-tête sous forme de quadruplets `Float32` `(x, y, z, aRank)` (stride = 4 floats / 16 octets), où le 4e float est le rang d'importance du cours d'eau (`aRank` $\in \{1, 2, 3, 4, 5, 6\}$) :

| Offset (octets) | Taille (octets) | Vue TypedArray & Transformation | Contenu & Description |
| :--- | ---: | :--- | :--- |
| `0` | `540 576` | `_ = new Float32Array(o)` (`135 144` floats) | `v = _.length / 4 = 33 786` sommets (`16 893` segments de 2 sommets) |
| *Séparation CPU* | `405 432` + `135 144` | `y = new Float32Array(v * 3)` et `b = new Float32Array(v)` | Extraction pour chaque sommet `e` de `position = (_[4*e], _[4*e+1], _[4*e+2])` dans `y` (`itemSize = 3`) et de `aRank = _[4*e+3]` dans `b` (`itemSize = 1`) |

---

### 2.3 Compatibilité binaire `GOBB` (`0x42424F47`) dans `setBaseGeometry` (`index-trains.js`)

Pour permettre aux scripts de génération de maillages personnalisés (Chantier 2, `scripts/build-globe-france.mjs`) de fournir soit le format binaire natif GOB, soit un conteneur binaire auto-descriptif préfixé par le magic number ASCII `"GOBB"` (`0x42424F47` en Little-Endian : octets `0x47, 0x4F, 0x42, 0x42`), la méthode `setBaseGeometry(landBuf, lakesBuf, bordersBuf, admin1Buf, riversBuf)` dans `index-trains.js` intègre un décodeur universel en amont :

1. **Détection de la signature `GOBB` (`0x42424F47`)** :
   - Inspection du premier `Uint32` en Little-Endian : `new DataView(buf).getUint32(0, true) === 0x42424F47`.
   - En-tête `GOBB` (16 octets) :
     - Offset `0` (`Uint32`) : Magic `0x42424F47` (`"GOBB"`).
     - Offset `4` (`Uint32`) : Version / Type de payload (`1` = maillage indexé, `2` = segments `stride 3`, `3` = segments `stride 4`).
     - Offset `8` (`Uint32`) : `vertexCount` (nombre de sommets).
     - Offset `12` (`Uint32`) : `indexCount` (nombre d'indices, ou `0` pour les primitives de lignes non indexées).
2. **Normalisation transparente vers le format natif attendu par `eh.prototype.setBaseGeometry`** :
   - **Pour un maillage (`land` ou `lakes`)** : si le buffer reçu porte l'en-tête `GOBB` ou si la taille du buffer correspond à un maillage sans le bloc intermédiaire de `u * 4` octets (`byteLength === 8 + u * 12 + d * 4` au lieu de `8 + u * 16 + d * 4`), le décodeur reconstruit ou ajuste dynamiquement les offsets pour extraire sans erreur `positions = Float32Array(..., u * 3)` et `indices = Uint32Array(..., d)`.
   - **Pour les segments (`country-borders`, `admin1-borders`, `rivers-lines`)** : si le buffer commence par l'en-tête `GOBB` (16 octets) ou contient des coordonnées géographiques `(lat, lon)` non projetées, il est automatiquement dé-encapsulé (`buf.slice(16)`) et normalisé au stride attendu (`4` floats pour `country-borders` et `rivers-lines`, `3` floats pour `admin1-borders`) avant la création des `THREE.BufferAttribute`.

---

## 3. Formats JSON des données réseau et algorithme de routage

### 3.1 Schéma de `cables.json` et correspondance ferroviaire

Dans `mirror-original/data/cables.json` comme dans `public/data/cables.json`, le fichier expose la liste des artères du réseau et un objet de statistiques globales :

```json
{
  "cables": [
    {
      "id": "lgv-sud-est",
      "name": "LGV Sud-Est (LN1 Paris — Lyon)",
      "kind": "subsea",
      "lengthKm": 409,
      "rfs": "1981",
      "owners": "SNCF Réseau",
      "polylines": [
        [
          [2.373, 48.844],
          [3.012, 47.992],
          [4.860, 45.760]
        ]
      ]
    }
  ],
  "stats": {
    "subseaCount": 12,
    "terrestrialCount": 38,
    "segmentCount": 184,
    "landingStationCount": 64,
    "cityCount": 42
  }
}
```

- **Convention des coordonnées dans `polylines`** : chaque câble/ligne possède un tableau de polylignes (`MultiLineString`), où chaque point est un couple **`[lon, lat]`** (norme GeoJSON : longitude d'abord, latitude ensuite).
- **Correspondance sémantique ferroviaire SNCF** :
  - `kind: "subsea"` $\longrightarrow$ **Lignes à Grande Vitesse (LGV)** (rendues avec la palette lumineuse primaire/haute intensité, vitesses de 270 à 320 km/h).
  - `kind: "terrestrial"` $\longrightarrow$ **Réseau Ferré National Classique (RFN)** (lignes structurantes Intercités / TER / fret, vitesses de 140 à 220 km/h).
  - `rfs` (*Ready For Service*) $\longrightarrow$ **Année de mise en service commercial** de la ligne (ex. `"1981"` pour la LN1, `"1989"` pour la LN2, `"2001"` pour la LN5, `"2017"` pour SEA/BPL).
  - `owners` $\longrightarrow$ **Gestionnaire d'infrastructure / Opérateur** (`"SNCF Réseau"`, `"LISEA"`, `"Eurostar Group / Getlink"`).

---

### 3.2 Schéma de `cities.json` et correspondance ferroviaire

Le fichier `cities.json` définit les nœuds majeurs sélectionnables dans l'interface et affichés sous forme de balises interactives sur le globe :

```json
{
  "cities": [
    {
      "id": "ply",
      "code": "FR-PLY",
      "name": "Paris Gare de Lyon",
      "country": "FR",
      "ixp": "Hub TGV Sud-Est / Méditerranée / Suisse-Italie",
      "ixpNets": 145,
      "lat": 48.8443,
      "lon": 2.3744,
      "graphNodeId": 0
    }
  ]
}
```

- **Correspondance sémantique ferroviaire SNCF** :
  - Chaque entrée de `cities` représente une **Grande Gare ou un Hub Ferroviaire SNCF** (Paris Gare de Lyon, Paris Montparnasse, Paris Gare du Nord, Paris Est, Lyon Part-Dieu, Marseille Saint-Charles, Bordeaux Saint-Jean, Lille Europe, Strasbourg, Rennes, Nantes, Toulouse Matabiau, Nice Ville, Londres St Pancras, Bruxelles-Midi, etc.).
  - `code` : code IATA/UIC court affiché dans les badges du HUD.
  - `ixp` : descriptif du pôle d'échange multimodal / faisceau de lignes desservi.
  - `ixpNets` : indicateur de densité de desserte (nombre quotidien de circulations TGV/TER ou voies à quai).
  - `graphNodeId` : identifiant entier (`0 .. N-1`) du sommet correspondant dans `graph.json` (`nodes[graphNodeId]`), permettant de lancer immédiatement la recherche de plus court chemin sans ambiguïté géométrique.

---

### 3.3 Schéma de `graph.json`

Le fichier `graph.json` contient la topologie mathématique utilisée par le moteur de routage :

```json
{
  "nodes": [
    {
      "id": 0,
      "lat": 48.8443,
      "lon": 2.3744,
      "kind": "city",
      "label": "Paris Gare de Lyon",
      "cityId": "ply"
    },
    {
      "id": 1,
      "lat": 47.9570,
      "lon": 3.5010,
      "kind": "landing",
      "label": "Bifurcation de Pasilly (LN1)",
      "cityId": null
    }
  ],
  "edges": [
    {
      "u": 0,
      "v": 1,
      "cableId": "lgv-sud-est",
      "polyIndex": 0,
      "distKm": 168.4,
      "latencyMs": 33.7,
      "kind": "subsea",
      "isPrimaryCable": true
    }
  ]
}
```

- **`nodes`** :
  - `id` : index entier séquentiel (`0 .. N-1`).
  - `kind` : `"city"` (gare majeure), `"landing"` (bifurcation LGV / raccordement / gare TGV de passage) ou `"junction"` (nœud de maillage).
  - `cityId` : clé étrangère vers `cities.json` lorsque le nœud est rattaché à une gare principale.
- **`edges`** :
  - `u`, `v` : identifiants des nœuds extrémités (graphe non orienté : chaque arête est insérée dans les deux sens `u -> v` et `v -> u` dans la liste d'adjacence).
  - `cableId` & `polyIndex` : référence vers la ligne dans `cables.json` et l'indice de sa sous-polyligne, permettant de reconstruire la géométrie 3D exacte du ruban de route.
  - `distKm` : distance géodésique/ferroviaire du tronçon en kilomètres.
  - `latencyMs` : coût temporel / métrique de traversée utilisé par Dijkstra.
  - `kind` : `"subsea"` (LGV), `"terrestrial"` (ligne classique RFN) ou `"interconnect"` (raccordement inter-gares / interconnexion urbaine).
  - `isPrimaryCable` : booléen indiquant si l'arête appartient à un axe magistral prioritaire.

---

### 3.4 Algorithme de routage Dijkstra à états dédoublés (`sf`, `pf`, `of`) et snapping topologique (`Bd`)

#### A. Snapping topologique ville $\rightarrow$ nœud du graphe (`Bd`)
Lorsqu'une ville/gare est sélectionnée :
1. Si `city.graphNodeId` est défini et correspond à un nœud valide de `graph.nodes`, ce nœud est utilisé directement.
2. Sinon, la fonction `Bd(city, graphNodes)` recherche le nœud du graphe minimisant la distance géodésique (formule de Haversine `Od(lat1, lon1, lat2, lon2)`) en privilégiant les nœuds connectés à au moins une arête active.

#### B. Graphe d'états dédoublés `(nodeId << 1) | prevWasInterconnect` (`sf`)
Afin d'interdire l'enchaînement irréaliste de deux tronçons d'interconnexion virtuels consécutifs (`kind === "interconnect"`, comme un transfert urbain entre deux gares parisiennes suivi immédiatement d'un autre transfert sans emprunter de ligne réelle), l'algorithme de Dijkstra (`sf`) dédouble l'espace d'états :

- Pour un graphe de $N$ nœuds (`N = graph.nodes.length`), les tableaux de coût `dist` (`Float64Array(2 * N)`), de prédécesseurs de nœud `prevState` (`Int32Array(2 * N)`) et d'arête `prevEdge` (`Int32Array(2 * N)`) sont dimensionnés à **$2N$ états**.
- Chaque état est codé sur un entier :
  $$\text{state} = (\text{nodeId} \ll 1) \mid \text{prevWasInterconnect}$$
  où `prevWasInterconnect` $\in \{0, 1\}$ vaut `1` si l'arête entrante était de type `"interconnect"`, et `0` sinon.
- **Règle de transition et pondération dans `sf(adj, startNodeId, goalNodeId, blockedCables, blockedEdges, penaltyMap)`** :
  - Depuis un état courant `currState` (`nodeId = currState >> 1`, `wasInter = currState & 1`), on parcourt chaque arête adjacente `edge`.
  - Si `edge.cableId` figure dans `blockedCables` (scénario de coupure/perturbation) ou si l'indice d'arête figure dans `blockedEdges`, l'arête est ignorée.
  - Si `wasInter === 1` et `edge.kind === "interconnect"`, la transition est **interdite** (empêche deux sauts d'interconnexion consécutifs).
  - Le coût de franchissement de l'arête combine `edge.latencyMs` (ou `edge.distKm` converti), un multiplicateur selon le type de ligne (favorisant les lignes à grande vitesse `"subsea"` et `isPrimaryCable`), et une éventuelle pénalité de diversité (`penaltyMap`) lors du calcul d'itinéraires alternatifs.
  - La file à priorité binaire (`MinHeap`) extrait l'état de coût minimal jusqu'à atteindre `(goalNodeId << 1) | 0` ou `(goalNodeId << 1) | 1`.

#### C. Reconstruction et lissage du chemin (`pf` et `of`)
- **`pf` (Calcul d'itinéraire principal et reroutage)** :
  - Exécute `sf` sur le réseau nominal pour obtenir l'itinéraire optimal (`primaryRoute`).
  - Lorsqu'un scénario de perturbation est actif (ex. travaux ou incident sur un axe LGV), exécute à nouveau `sf` en passant l'ensemble des `cableId` et arêtes impactés dans `blockedCables` / `blockedEdges`, produisant l'itinéraire de détournement (`reroutedRoute`) ainsi que le différentiel de distance (`+Δ km`) et de temps/latence.
- **`of` (Assemblage géométrique et métriques de route)** :
  - Remonte les tableaux `prevState` et `prevEdge` de la destination jusqu'à l'origine.
  - Concatène les coordonnées 3D des segments franchis en orientant chaque polyligne dans le sens de parcours (`u -> v`), élimine les doublons aux jonctions et calcule les arcs cumulés (`Qm`) pour animer le flux lumineux le long du trajet.

---

## 4. Adaptation des villes par défaut, de la caméra et des scénarios dans `index-trains.js`

### 4.1 Villes par défaut, enrichissement et presets (`index-DTLCJOtM.js` vs `index-trains.js`)

| Aspect technique | Bundle original (`index-DTLCJOtM.js`) | Adaptation SNCF (`index-trains.js`) |
| :--- | :--- | :--- |
| **Villes sélectionnées au démarrage** | `fromCityId = "lon"` (**Londres**) et `toCityId = "tyo"` (**Tokyo**) | Sélection résiliente en cascade :<br>• **Origine** : `"ply"` $\rightarrow$ `"par"` (**Paris Gare de Lyon**) $\rightarrow$ 1re gare contenant `"Paris"` $\rightarrow$ `cities[0].id`<br>• **Destination** : `"msc"` $\rightarrow$ `"mrs"` (**Marseille Saint-Charles**) $\rightarrow$ `"lpd"` (**Lyon Part-Dieu**) $\rightarrow$ `cities[1].id` |
| **Enrichissement automatique (`sh` / `rh`)** | La fonction `sh(cities, graph)` appelait `rh(...)` pour injecter des villes mondiales synthétiques codées en dur si elles manquaient dans `cities.json` | La fonction d'injection mondiale `rh` est **désactivée / court-circuitée** afin qu'aucune métropole étrangère hors-réseau (Tokyo, New York, Singapour…) ne pollue la carte ferroviaire française |
| **Presets rapides d'itinéraires (`zp`)** | Couples intercontinentaux (`lon` $\leftrightarrow$ `tyo`, `nyc` $\leftrightarrow$ `lon`, `fra` $\leftrightarrow$ `sin`, `sfo` $\leftrightarrow$ `tyo`, `mrs` $\leftrightarrow$ `bom`) | Presets TGV structurants du réseau SNCF :<br>1. **Paris $\leftrightarrow$ Marseille** (`ply` $\leftrightarrow$ `msc`)<br>2. **Paris $\leftrightarrow$ Lyon** (`ply` $\leftrightarrow$ `lpd`)<br>3. **Paris $\leftrightarrow$ Bordeaux** (`pmp`/`ply` $\leftrightarrow$ `bdx`)<br>4. **Paris $\leftrightarrow$ Lille** (`pno`/`ply` $\leftrightarrow$ `lil`)<br>5. **Paris $\leftrightarrow$ Strasbourg** (`pes`/`ply` $\leftrightarrow$ `sxb`) |

---

### 4.2 Scénarios originaux (`Jd`, `mf`, `hf`) vs les 5 scénarios ferroviaires SNCF

Dans le bundle original (`index-DTLCJOtM.js`), les constantes et fonctions `Jd`, `mf` et `hf` définissaient des scénarios de coupures de câbles sous-marins mondiaux :
- `red-sea` (*Red Sea Crisis — Bab el-Mandeb Cuts*, coupure des câbles AAE-1, Seacom, EIG entre l'Europe et l'Asie),
- `transatlantic` (*Transatlantic Trunk Disruption*),
- `luzon-strait` (*Luzon Strait Seismic Event*),
- `mediterranean-hub` (*Marseille / Sicily Landing Fault*),
- `west-africa` (*West Africa Trench Slide*).

Dans `index-trains.js`, ces scénarios sont remplacés par **5 scénarios ferroviaires SNCF** centrés sur les grands corridors à grande vitesse français et européens :

| Identifiant (`id`) | Titre du scénario SNCF | Axe / Lignes ciblées (`cableId`) | Couple de gares associé | Caméra cible `(lat, lon, dist)` |
| :--- | :--- | :--- | :--- | :--- |
| `lgv-sud-est` | **Axe LGV Sud-Est (LN1 Paris — Lyon)** | `lgv-sud-est`, `ln1` (délestage via ligne classique PLM Bourgogne en cas de saturation/incident) | Paris Gare de Lyon (`ply`) $\leftrightarrow$ Lyon Part-Dieu (`lpd`) | `lat: 47.2, lon: 3.8, dist: 1.28` |
| `lgv-atlantique` | **Axe LGV Atlantique & SEA (LN2 / Tours — Bordeaux)** | `lgv-atlantique`, `lgv-sea`, `ln2` (itinéraire de secours via Poitiers / Angoulême classique) | Paris (`pmp`/`ply`) $\leftrightarrow$ Bordeaux Saint-Jean (`bdx`) | `lat: 46.8, lon: 0.6, dist: 1.30` |
| `lgv-nord` | **Axe LGV Nord (LN3 Paris — Lille — Belgique)** | `lgv-nord`, `ln3` (report via Amiens / Arras sur le réseau classique Nord) | Paris (`pno`/`ply`) $\leftrightarrow$ Lille Europe (`lil`) | `lat: 49.8, lon: 2.7, dist: 1.25` |
| `lgv-mediterranee` | **Axe LGV Méditerranée (LN5 Valence — Avignon — Marseille)** | `lgv-mediterranee`, `ln5` (basculement via la vallée du Rhône classique rive gauche/droite) | Lyon Part-Dieu (`lpd`) / Paris (`ply`) $\leftrightarrow$ Marseille Saint-Charles (`msc`) | `lat: 44.1, lon: 4.8, dist: 1.26` |
| `eurostar-londres` | **Corridor Eurostar & Tunnel sous la Manche (Paris — Londres)** | `eurostar-londres`, `channel-tunnel`, `hs1` (liaison transmanche haute vitesse vers Londres St Pancras) | Paris (`pno`/`ply`) $\leftrightarrow$ Londres (`lon`/`stp`) ou Lille (`lil`) | `lat: 50.4, lon: 1.4, dist: 1.28` |

---

### 4.3 Centrage caméra initial sur la France et mise en valeur visuelle dans le shader `Tm`

#### A. Pose initiale de la caméra sur la France
Alors que `index-DTLCJOtM.js` initialisait la caméra à une distance globale éloignée (`lat: 24, lon: 18, dist: 2.45`), `index-trains.js` configure la pose initiale et la pose de réinitialisation (`resetView`) directement au-dessus de l'Hexagone :
- **Latitude initiale** : `currentLat = targetLat = 46.5` ($46{,}5^\circ\text{ N}$, centre géographique de la France métropolitaine, secteur Berry / Auvergne).
- **Longitude initiale** : `currentLon = targetLon = 2.3` ($2{,}3^\circ\text{ E}$).
- **Distance caméra initiale** : `currentDist = targetDist = 1.35` (rayon unitaire `Um = 1`, soit une altitude de `0.35` au-dessus de la surface permettant d'embrasser l'ensemble des frontières françaises, de Lille à Marseille et de Brest à Strasbourg).

#### B. Mise en valeur de la France en gris clair lumineux dans le fragment shader des terres (`Tm`)
Dans le shader GLSL `Tm` (appliqué au maillage `landMat`), chaque fragment de terre émergée dispose de sa position 3D sur la sphère `vWorldPos` (ou `vPos`). Le shader calcule un masque géographique dédié à la France métropolitaine :
1. **Reconstruction des coordonnées sphériques locales dans le fragment shader** :
   - À partir du vecteur normalisé `p = normalize(vWorldPos)`, le shader évalue la latitude $\text{lat} = \arcsin(p_y) \cdot \frac{180}{\pi}$ et la longitude $\text{lon} = \text{atan2}(p_z, -p_x) \cdot \frac{180}{\pi} - 180$ (ou calcule la distance angulaire / euclidienne par rapport au centroïde français `Jm(46.5, 2.3, 1.0)` combinée à une boîte englobante adoucie $\text{lat} \in [41.3^\circ, 51.2^\circ]$, $\text{lon} \in [-5.2^\circ, 9.6^\circ]$).
2. **Contraste de luminance France vs Reste du monde** :
   - **Territoire français (`franceMask -> 1.0`)** : la surface terrestre est rendue en **gris clair lumineux** (albédo rehaussé autour de `vec3(0.28, 0.31, 0.36)` avec hachures fines et rehaut spéculaire doux), offrant un fond cartographique lisible et contrasté aux lignes LGV et aux trains en mouvement.
   - **Reste du monde (`franceMask -> 0.0`)** : les terres hors de France sont **fortement atténuées** (assombries vers le gris anthracite profond `#0D1015` / multiplicateur d'intensité réduit), ce qui détache immédiatement la silhouette de la France dès l'ouverture de l'application.

---

## 5. Hooks globaux exposés sur `window` et événements

Pour permettre aux modules externes du projet (`src/app-trains-patch.js`, `src/globe-france-overlay.js`, `src/train-position-engine.js`, `src/trains-hud-overlay.js`) et aux tests automatisés de piloter la scène 3D et d'ajouter des calques WebGL temps réel (comme les rames TGV en mouvement), `index-trains.js` expose deux objets globaux sur `window` ainsi qu'un événement DOM dédié.

### 5.1 `window.__GOB_GLOBE_INSTANCE__`

Référence directe vers l'instance active du contrôleur `eh` dès son instanciation.

#### Propriétés exposées
| Propriété | Type | Description |
| :--- | :--- | :--- |
| `scene` | `THREE.Scene` | Scène Three.js principale contenant le globe et l'éclairage |
| `globeGroup` | `THREE.Group` | Groupe racine 3D recevant les maillages géographiques, les lignes et les overlays de trains |
| `camera` | `THREE.PerspectiveCamera` | Caméra perspective active |
| `renderer` | `THREE.WebGLRenderer` | Contexte et moteur de rendu WebGL2 |
| `currentLat`, `currentLon`, `currentDist` | `number` | Coordonnées sphériques courantes de la caméra (interpolées à chaque frame) |
| `targetLat`, `targetLon`, `targetDist` | `number` | Coordonnées sphériques cibles vers lesquelles la caméra converge (`46.5`, `2.3`, `1.35` par défaut) |
| `earthMat` | `THREE.ShaderMaterial` | Matériau de la sphère océanique et du halo atmosphérique |
| `landMat` | `THREE.ShaderMaterial` | Matériau du maillage terrestre (`Tm`, incluant le masque lumineux France) |
| `borderMat` | `THREE.ShaderMaterial` | Matériau des frontières internationales (`country-borders.bin`) |
| `admin1Mat` | `THREE.ShaderMaterial` | Matériau des frontières régionales (`admin1-borders.bin`) |
| `riverMat` | `THREE.ShaderMaterial` | Matériau des cours d'eau (`rivers-lines.bin`) |
| `webMat` | `THREE.ShaderMaterial` | Matériau du réseau ferré global et des impulsions lumineuses (`Bm`) |
| `ribbonMat` | `THREE.ShaderMaterial` | Matériau des rubans d'itinéraires actifs |
| `cityMat` | `THREE.ShaderMaterial` | Matériau des points de gares principales |
| `landingMat` | `THREE.ShaderMaterial` | Matériau des bifurcations et points d'atterrissement |

#### Méthodes de contrôle caméra et scène
| Méthode | Signature & Comportement |
| :--- | :--- |
| `zoomFactor(factor)` | Multiplie la distance cible `targetDist` par `factor` en la bornant dans l'intervalle autorisé `[Wm, Gm]` (`[1.06, 3.85]`). Exemple : `zoomFactor(0.85)` zoome vers la surface. |
| `resetView()` | Réinitialise la caméra sur la vue nominale de la France (`targetLat = 46.5`, `targetLon = 2.3`, `targetDist = 1.35`). |
| `flyToFrance(dist = 1.35)` | Anime la caméra vers le centre de la France métropolitaine `(46.5° N, 2.3° E)` à la distance `dist` spécifiée. |
| `flyToRoute(routeOrCoords, options)` | Oriente et ajuste automatiquement `targetLat`, `targetLon` et `targetDist` pour cadrer de façon optimale le barycentre et l'emprise angulaire d'un itinéraire ferroviaire. |
| `panCameraToUnit(unitVec3, dist)` | Convertit un vecteur unitaire 3D `(x, y, z)` sur la sphère en `(lat, lon)` via `Ym` et déplace `targetLat` / `targetLon` (et optionnellement `targetDist`) vers ce point. |
| `updateCameraTransform()` | Recalcule immédiatement la position cartésienne `camera.position` via `Jm(currentLat, currentLon, currentDist)` et oriente la caméra vers le centre du globe (`camera.lookAt(0, 0, 0)`). |

---

### 5.2 `window.__GOB_THREE__`

Objet exposant les constructeurs Three.js internes du bundle et les fonctions de projection sphérique afin que les scripts externes (`/src/globe-france-overlay.js`, `/src/trains-hud-overlay.js`) puissent instancier des objets 3D compatibles avec la même instance de Three.js sans dupliquer la bibliothèque :

| Clé exposée sur `window.__GOB_THREE__` | Nature | Description |
| :--- | :--- | :--- |
| `Vector3` | Classe `THREE.Vector3` | Vecteur 3D `(x, y, z)` |
| `Color` | Classe `THREE.Color` | Gestion des couleurs RGB / hexadécimales |
| `ShaderMaterial` | Classe `THREE.ShaderMaterial` | Matériau GLSL personnalisé (`vertexShader`, `fragmentShader`, `uniforms`) |
| `BufferGeometry` | Classe `THREE.BufferGeometry` | Géométrie GPU indexée ou non indexée |
| `BufferAttribute` | Classe `THREE.BufferAttribute` | Attribut de buffer générique |
| `Float32BufferAttribute` | Classe `THREE.Float32BufferAttribute` | Attribut GPU typé `Float32Array` |
| `Mesh` | Classe `THREE.Mesh` | Maillage 3D surfacique |
| `LineSegments` | Classe `THREE.LineSegments` | Segments de lignes 3D par paires de sommets |
| `Points` | Classe `THREE.Points` | Nuage de points 3D (utilisé notamment pour les marqueurs de rames et de gares) |
| `latLonToVec3` | Fonction `Jm(lat, lon, r = 1, target)` | Convertit `(lat, lon, r)` en `THREE.Vector3(x, y, z)` selon la convention GOB |
| `vec3ToLatLon` | Fonction `Ym(vec3)` | Convertit un `THREE.Vector3(x, y, z)` en `{ lat, lon }` en degrés |

---

### 5.3 Événement DOM `gob:globe-ready`

Dès que le contrôleur `eh` est initialisé, attaché au conteneur DOM, et enregistré dans `window.__GOB_GLOBE_INSTANCE__` (et que la géométrie de base est prête), `index-trains.js` émet un événement personnalisé sur `window` :

```js
window.dispatchEvent(
  new CustomEvent("gob:globe-ready", {
    detail: {
      globe: window.__GOB_GLOBE_INSTANCE__,
      three: window.__GOB_THREE__,
    },
  })
);
```

Les modules d'extension (`/src/globe-france-overlay.js`, `/src/trains-hud-overlay.js`) peuvent ainsi s'attacher de manière synchrone ou asynchrone sans condition de course :

```js
if (window.__GOB_GLOBE_INSTANCE__) {
  mountOverlay(window.__GOB_GLOBE_INSTANCE__, window.__GOB_THREE__);
} else {
  window.addEventListener("gob:globe-ready", (event) => {
    mountOverlay(event.detail.globe, event.detail.three);
  }, { once: true });
}
```
