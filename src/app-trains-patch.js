/**
 * Réseau Ferré National — Atlas 3D Grande Vitesse & Flux SNCF
 * Patch pré-bundle & Intercepteurs WebGL2 / Three.js
 * Fichier : /src/app-trains-patch.js
 *
 * Chargé en script classique synchrone dans <head> AVANT /assets/index-trains.js
 * et /assets/index-DTLCJOtM.js. Aucun import/export ES module top-level.
 *
 * Responsabilités :
 *  1. Formules sphériques exactes GOB : (lat, lon) <-> (x, y, z) sur sphère unité (Um = 1)
 *  2. Interception WebGL shaderSource :
 *     - Masque géographique GLSL haute précision de la France métropolitaine + Corse
 *     - Conservation du vrai basalte sombre texturé de gob.uixninja.com sur la France
 *       et atténuation douce du reste du monde pour faire ressortir les faisceaux WebGL additifs
 *     - Frontières fines et élégantes (sans trait blanc baveux)
 *     - Respect intégral du shader natif `rm` / `webMat` des lignes ferroviaires et de son onde `igniteAge`
 *  3. Interception non-intrusive du contrôleur Three.js `eh` (window.__GOB_CONTROLLER__ / window.__GOB_GLOBE_INSTANCE__)
 *     - Respect total de la cinématique d'ouverture native de `index-trains.js`
 *     - Filtrage chromatique subtil par compagnie (`window.__GOB_SET_BRAND_FILTER__`) sans couper la caméra
 *  4. Capture temps réel des matrices caméra (WebGL uniformMatrix4fv + caméra Three.js)
 *     et projection 3D -> 2D écran via window.__GOB_PROJECT_LATLON__(lat, lon, radius)
 *  5. Méthodes de navigation manuelle : window.__GOB_FLY_TO__, window.__GOB_VIEW_WORLD__, window.__GOB_VIEW_FRANCE__
 */
(function (global) {
  "use strict";

  if (global.__GOB_TRAINS_PATCH_LOADED__) {
    return;
  }
  global.__GOB_TRAINS_PATCH_LOADED__ = true;

  // ==========================================================================
  // 1. CONSTANTES & MATHÉMATIQUES SPHÉRIQUES EXACTES GOB (Um = 1)
  // ==========================================================================
  var DEG2RAD = Math.PI / 180;
  var RAD2DEG = 180 / Math.PI;
  var GLOBE_RADIUS = 1.0;
  var MIN_DIST = 1.06;
  var MAX_DIST = 3.85;

  var FRANCE_CENTER_LAT = 46.5;
  var FRANCE_CENTER_LON = 2.3;
  var FRANCE_DEFAULT_DIST = 1.28;

  function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
  }

  function smoothstep(edge0, edge1, x) {
    var t = clamp((x - edge0) / (edge1 - edge0 || 1e-9), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
  }

  /**
   * Convertit (lat, lon) en degrés vers (x, y, z) selon la formule exacte `Jm` de GOB :
   *   theta = (lon + 180) * DEG2RAD
   *   phi   = (90 - lat) * DEG2RAD
   *   x = -radius * sin(phi) * cos(theta)
   *   y =  radius * cos(phi)
   *   z =  radius * sin(phi) * sin(theta)
   */
  function latLonToXYZ(lat, lon, radius) {
    var r = radius !== undefined ? Number(radius) : GLOBE_RADIUS;
    var la = Number(lat) || 0;
    var lo = Number(lon) || 0;
    var theta = (lo + 180.0) * DEG2RAD;
    var phi = (90.0 - la) * DEG2RAD;
    var sinPhi = Math.sin(phi);
    return {
      x: -r * sinPhi * Math.cos(theta),
      y: r * Math.cos(phi),
      z: r * sinPhi * Math.sin(theta),
    };
  }

  /**
   * Convertit (x, y, z) ou un objet {x, y, z} en {lat, lon} en degrés selon `Ym` de GOB.
   */
  function xyzToLatLon(xOrVec, y, z) {
    var vx = xOrVec;
    var vy = y;
    var vz = z;
    if (xOrVec && typeof xOrVec === "object") {
      vx = xOrVec.x;
      vy = xOrVec.y;
      vz = xOrVec.z;
    }
    vx = Number(vx) || 0;
    vy = Number(vy) || 0;
    vz = Number(vz) || 0;
    var len = Math.hypot(vx, vy, vz) || 1.0;
    var inv = 1.0 / len;
    var lat = Math.asin(clamp(vy * inv, -1.0, 1.0)) * RAD2DEG;
    var lon = Math.atan2(vz * inv, -vx * inv) * RAD2DEG - 180.0;
    while (lon < -180.0) lon += 360.0;
    while (lon > 180.0) lon -= 360.0;
    return { lat: lat, lon: lon };
  }

  /**
   * Multiplie deux matrices 4x4 colonne-majeure (convention WebGL / Three.js) : out = a * b
   */
  function multiplyMat4(a, b, out) {
    var dst = out || new Float32Array(16);
    var a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    var a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    var a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    var a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

    for (var col = 0; col < 4; col++) {
      var idx = col * 4;
      var b0 = b[idx];
      var b1 = b[idx + 1];
      var b2 = b[idx + 2];
      var b3 = b[idx + 3];
      dst[idx]     = a00 * b0 + a10 * b1 + a20 * b2 + a30 * b3;
      dst[idx + 1] = a01 * b0 + a11 * b1 + a21 * b2 + a31 * b3;
      dst[idx + 2] = a02 * b0 + a12 * b1 + a22 * b2 + a32 * b3;
      dst[idx + 3] = a03 * b0 + a13 * b1 + a23 * b2 + a33 * b3;
    }
    return dst;
  }

  /**
   * Extrait la position caméra monde (x, y, z) depuis une viewMatrix 4x4 colonne-majeure.
   */
  function extractCameraPosFromViewMatrix(m) {
    var tx = m[12], ty = m[13], tz = m[14];
    return {
      x: -(m[0] * tx + m[1] * ty + m[2] * tz),
      y: -(m[4] * tx + m[5] * ty + m[6] * tz),
      z: -(m[8] * tx + m[9] * ty + m[10] * tz),
    };
  }

  /**
   * Construit une matrice de projection perspective colonne-majeure (fallback initial avant 1re frame).
   */
  function makePerspectiveMat4(fovDeg, aspect, near, far, out) {
    var dst = out || new Float32Array(16);
    var f = 1.0 / Math.tan(fovDeg * 0.5 * DEG2RAD);
    var nf = 1.0 / (near - far);
    dst.fill(0);
    dst[0] = f / Math.max(aspect || 1, 1e-4);
    dst[5] = f;
    dst[10] = (far + near) * nf;
    dst[11] = -1.0;
    dst[14] = 2.0 * far * near * nf;
    return dst;
  }

  /**
   * Construit une viewMatrix colonne-majeure regardant l'origine depuis (lat, lon, dist).
   */
  function makeLookAtViewMat4(lat, lon, dist, out) {
    var dst = out || new Float32Array(16);
    var eye = latLonToXYZ(lat, lon, dist);
    var len = Math.hypot(eye.x, eye.y, eye.z) || 1.0;
    var zx = eye.x / len;
    var zy = eye.y / len;
    var zz = eye.z / len;
    var ux = 0.0, uy = 1.0, uz = 0.0;
    if (Math.abs(zy) > 0.995) {
      ux = 1.0; uy = 0.0; uz = 0.0;
    }
    var xx = uy * zz - uz * zy;
    var xy = uz * zx - ux * zz;
    var xz = ux * zy - uy * zx;
    var xLen = Math.hypot(xx, xy, xz) || 1.0;
    xx /= xLen; xy /= xLen; xz /= xLen;
    var yx = zy * xz - zz * xy;
    var yy = zz * xx - zx * xz;
    var yz = zx * xy - zy * xx;

    dst[0] = xx; dst[4] = xy; dst[8]  = xz; dst[12] = -(xx * eye.x + xy * eye.y + xz * eye.z);
    dst[1] = yx; dst[5] = yy; dst[9]  = yz; dst[13] = -(yx * eye.x + yy * eye.y + yz * eye.z);
    dst[2] = zx; dst[6] = zy; dst[10] = zz; dst[14] = -(zx * eye.x + zy * eye.y + zz * eye.z);
    dst[3] = 0;  dst[7] = 0;  dst[11] = 0;  dst[15] = 1.0;
    return dst;
  }

  // Polygone de référence de la France métropolitaine (Hexagone) [lon, lat]
  var FRANCE_HEX_POLYGON = [
    [-5.60, 48.50], [-5.20, 47.00], [-2.50, 44.50],
    [-1.79, 43.34], [-1.30, 43.05], [-0.50, 42.78], [0.15, 42.66], [0.85, 42.68],
    [1.72, 42.58], [1.90, 42.39], [2.55, 42.34], [3.19, 42.43],
    [3.80, 42.50], [6.60, 42.80], [7.52, 43.65],
    [7.54, 43.77], [7.68, 44.08], [7.05, 44.25], [6.95, 44.45], [6.72, 44.92], [7.02, 45.25], [6.90, 45.84],
    [6.86, 46.28], [6.55, 46.40], [6.20, 46.18], [5.95, 46.12], [6.06, 46.42], [6.45, 46.75], [6.92, 47.25], [7.10, 47.48], [7.58, 47.58],
    [7.62, 48.15], [7.80, 48.60], [8.24, 48.98], [7.50, 49.18], [6.95, 49.22], [6.38, 49.47],
    [5.80, 49.54], [5.20, 49.68], [4.86, 50.16], [4.20, 50.28], [3.22, 50.78], [2.75, 50.82], [2.55, 51.10],
    [1.80, 51.05], [1.42, 50.75], [0.50, 50.25], [-1.80, 49.85], [-4.50, 49.20]
  ];

  function computeFranceMaskJS(lat, lon) {
    if (lat < 41.15 || lat > 51.30 || lon < -5.80 || lon > 9.80) {
      return 0.0;
    }
    var corseDx = Math.max(8.48 - lon, 0.0, lon - 9.62);
    var corseDy = Math.max(41.33 - lat, 0.0, lat - 43.06);
    var corseOutside = Math.hypot(corseDx, corseDy);
    var corseInside = Math.min(lon - 8.48, 9.62 - lon, lat - 41.33, 43.06 - lat);
    var sdCorse = corseInside > 0 ? corseInside : -corseOutside;
    var maskCorse = smoothstep(-0.12, 0.01, sdCorse);

    var inside = false;
    var minDistSq = Infinity;
    for (var i = 0, j = FRANCE_HEX_POLYGON.length - 1; i < FRANCE_HEX_POLYGON.length; j = i++) {
      var xi = FRANCE_HEX_POLYGON[i][0], yi = FRANCE_HEX_POLYGON[i][1];
      var xj = FRANCE_HEX_POLYGON[j][0], yj = FRANCE_HEX_POLYGON[j][1];
      if (((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi)) {
        inside = !inside;
      }
      var dx = xj - xi, dy = yj - yi;
      var t = clamp(((lon - xi) * dx + (lat - yi) * dy) / (dx * dx + dy * dy + 1e-12), 0.0, 1.0);
      var px = xi + t * dx - lon;
      var py = yi + t * dy - lat;
      var d2 = px * px + py * py;
      if (d2 < minDistSq) minDistSq = d2;
    }
    var sdHex = (inside ? 1.0 : -1.0) * Math.sqrt(minDistSq);
    var maskHex = smoothstep(-0.15, 0.01, sdHex);
    return Math.max(maskHex, maskCorse);
  }

  // ==========================================================================
  // 2. SHADERS GLSL INJECTABLES (MASQUE FRANCE BASALTE SOMBRE & FRONTIÈRES FINES)
  // ==========================================================================
  var gobFranceMaskGLSL = [
    "// GOB_FRANCE_PATCHED",
    "void gobEvalEdge(vec2 p, vec2 a, vec2 b, inout float s, inout float minD2) {",
    "  vec2 e = b - a;",
    "  vec2 w = p - a;",
    "  vec2 proj = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-8), 0.0, 1.0);",
    "  minD2 = min(minD2, dot(proj, proj));",
    "  bool c1 = (a.y <= p.y);",
    "  bool c2 = (b.y > p.y);",
    "  bool c3 = (e.x * w.y > e.y * w.x);",
    "  if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;",
    "}",
    "float computeFranceMask(vec3 unitP) {",
    "  vec3 u = normalize(unitP);",
    "  float gobLat = degrees(asin(clamp(u.y, -1.0, 1.0)));",
    "  float gobLon = degrees(atan(u.z, -u.x)) - 180.0;",
    "  if (gobLon < -180.0) gobLon += 360.0;",
    "  if (gobLon > 180.0) gobLon -= 360.0;",
    "  if (gobLat < 41.15 || gobLat > 51.30 || gobLon < -5.80 || gobLon > 9.80) {",
    "    return 0.0;",
    "  }",
    "  // Masque Corse (entre Bonifacio 41.38N et Cap Corse 43.03N)",
    "  float cDx = max(max(8.48 - gobLon, gobLon - 9.62), 0.0);",
    "  float cDy = max(max(41.33 - gobLat, gobLat - 43.06), 0.0);",
    "  float cIn = min(min(gobLon - 8.48, 9.62 - gobLon), min(gobLat - 41.33, 43.06 - gobLat));",
    "  float sdCorse = cIn > 0.0 ? cIn : -length(vec2(cDx, cDy));",
    "  float maskCorse = smoothstep(-0.12, 0.01, sdCorse);",
    "  // Masque Hexagone haute précision (aligné sur les sommets exacts de country-borders.bin : Pyrénées, Alpes, Jura, Rhin, Ardennes, Flandre)",
    "  vec2 p = vec2(gobLon, gobLat);",
    "  float s = 1.0;",
    "  float d2 = 1e6;",
    "  gobEvalEdge(p, vec2(-5.60, 48.50), vec2(-2.20, 44.50), s, d2);",
    "  gobEvalEdge(p, vec2(-2.20, 44.50), vec2(-1.7946, 43.4077), s, d2);",
    "  gobEvalEdge(p, vec2(-1.7946, 43.4077), vec2(-1.7550, 43.3243), s, d2);",
    "  gobEvalEdge(p, vec2(-1.7550, 43.3243), vec2(-1.4094, 43.2393), s, d2);",
    "  gobEvalEdge(p, vec2(-1.4094, 43.2393), vec2(-1.4814, 43.0709), s, d2);",
    "  gobEvalEdge(p, vec2(-1.4814, 43.0709), vec2(-1.3698, 43.0379), s, d2);",
    "  gobEvalEdge(p, vec2(-1.3698, 43.0379), vec2(-1.3014, 43.1004), s, d2);",
    "  gobEvalEdge(p, vec2(-1.3014, 43.1004), vec2(-1.1754, 43.0205), s, d2);",
    "  gobEvalEdge(p, vec2(-1.1754, 43.0205), vec2(-0.7614, 42.9389), s, d2);",
    "  gobEvalEdge(p, vec2(-0.7614, 42.9389), vec2(-0.5850, 42.7983), s, d2);",
    "  gobEvalEdge(p, vec2(-0.5850, 42.7983), vec2(-0.3006, 42.8261), s, d2);",
    "  gobEvalEdge(p, vec2(-0.3006, 42.8261), vec2(-0.0414, 42.6890), s, d2);",
    "  gobEvalEdge(p, vec2(-0.0414, 42.6890), vec2( 0.6318, 42.6890), s, d2);",
    "  gobEvalEdge(p, vec2( 0.6318, 42.6890), vec2( 0.6966, 42.8452), s, d2);",
    "  gobEvalEdge(p, vec2( 0.6966, 42.8452), vec2( 1.3482, 42.6907), s, d2);",
    "  gobEvalEdge(p, vec2( 1.3482, 42.6907), vec2( 1.4274, 42.5952), s, d2);",
    "  gobEvalEdge(p, vec2( 1.4274, 42.5952), vec2( 1.7406, 42.5570), s, d2);",
    "  gobEvalEdge(p, vec2( 1.7406, 42.5570), vec2( 1.9278, 42.4268), s, d2);",
    "  gobEvalEdge(p, vec2( 1.9278, 42.4268), vec2( 1.9854, 42.3591), s, d2);",
    "  gobEvalEdge(p, vec2( 1.9854, 42.3591), vec2( 2.2014, 42.4216), s, d2);",
    "  gobEvalEdge(p, vec2( 2.2014, 42.4216), vec2( 2.6514, 42.3400), s, d2);",
    "  gobEvalEdge(p, vec2( 2.6514, 42.3400), vec2( 2.8926, 42.4563), s, d2);",
    "  gobEvalEdge(p, vec2( 2.8926, 42.4563), vec2( 3.2130, 42.4303), s, d2);",
    "  gobEvalEdge(p, vec2( 3.2130, 42.4303), vec2( 6.60, 42.80), s, d2);",
    "  gobEvalEdge(p, vec2( 6.60, 42.80), vec2( 7.54, 43.77), s, d2);",
    "  gobEvalEdge(p, vec2( 7.54, 43.77), vec2( 7.68, 44.08), s, d2);",
    "  gobEvalEdge(p, vec2( 7.68, 44.08), vec2( 6.95, 44.45), s, d2);",
    "  gobEvalEdge(p, vec2( 6.95, 44.45), vec2( 6.72, 44.92), s, d2);",
    "  gobEvalEdge(p, vec2( 6.72, 44.92), vec2( 7.02, 45.25), s, d2);",
    "  gobEvalEdge(p, vec2( 7.02, 45.25), vec2( 6.90, 45.84), s, d2);",
    "  gobEvalEdge(p, vec2( 6.90, 45.84), vec2( 6.86, 46.28), s, d2);",
    "  gobEvalEdge(p, vec2( 6.86, 46.28), vec2( 6.55, 46.40), s, d2);",
    "  gobEvalEdge(p, vec2( 6.55, 46.40), vec2( 6.20, 46.18), s, d2);",
    "  gobEvalEdge(p, vec2( 6.20, 46.18), vec2( 5.95, 46.12), s, d2);",
    "  gobEvalEdge(p, vec2( 5.95, 46.12), vec2( 6.06, 46.42), s, d2);",
    "  gobEvalEdge(p, vec2( 6.06, 46.42), vec2( 7.10, 47.48), s, d2);",
    "  gobEvalEdge(p, vec2( 7.10, 47.48), vec2( 7.58, 47.58), s, d2);",
    "  gobEvalEdge(p, vec2( 7.58, 47.58), vec2( 7.80, 48.60), s, d2);",
    "  gobEvalEdge(p, vec2( 7.80, 48.60), vec2( 8.24, 48.98), s, d2);",
    "  gobEvalEdge(p, vec2( 8.24, 48.98), vec2( 6.95, 49.22), s, d2);",
    "  gobEvalEdge(p, vec2( 6.95, 49.22), vec2( 5.80, 49.54), s, d2);",
    "  gobEvalEdge(p, vec2( 5.80, 49.54), vec2( 5.20, 49.68), s, d2);",
    "  gobEvalEdge(p, vec2( 5.20, 49.68), vec2( 4.86, 50.16), s, d2);",
    "  gobEvalEdge(p, vec2( 4.86, 50.16), vec2( 4.20, 50.28), s, d2);",
    "  gobEvalEdge(p, vec2( 4.20, 50.28), vec2( 3.22, 50.78), s, d2);",
    "  gobEvalEdge(p, vec2( 3.22, 50.78), vec2( 2.55, 51.10), s, d2);",
    "  gobEvalEdge(p, vec2( 2.55, 51.10), vec2( 1.80, 51.05), s, d2);",
    "  gobEvalEdge(p, vec2( 1.80, 51.05), vec2( 1.42, 50.75), s, d2);",
    "  gobEvalEdge(p, vec2( 1.42, 50.75), vec2( 0.50, 50.25), s, d2);",
    "  gobEvalEdge(p, vec2( 0.50, 50.25), vec2(-1.80, 49.85), s, d2);",
    "  gobEvalEdge(p, vec2(-1.80, 49.85), vec2(-4.50, 49.20), s, d2);",
    "  gobEvalEdge(p, vec2(-4.50, 49.20), vec2(-5.60, 48.50), s, d2);",
    "  float sdHex = -s * sqrt(max(d2, 0.0));",
    "  float maskHex = smoothstep(-0.004, 0.004, sdHex);",
    "  return max(maskHex, maskCorse);",
    "}"
  ].join("\n");

  /**
   * Transforme à la volée le code source GLSL des shaders GOB lors de l'appel à gl.shaderSource.
   * Ne modifie PAS le shader `rm` / `webMat` des lignes ferroviaires afin de préserver
   * l'intensité lumineuse et l'animation d'ouverture `igniteAge` / `uIntroActive` natives de gob.uixninja.com.
   */
  function transformShaderSource(src) {
    if (typeof src !== "string" || src.indexOf("GOB_FRANCE_PATCHED") !== -1) {
      return src;
    }

    // 1. Fragment shader terrestre (`Tm` / `Am` / `earthMat` / `landMat`) :
    // Garde la vraie couleur basalte sombre texturée avec ses hachures topographiques d'origine intactes
    if (
      (src.indexOf("uniform vec3 uReliefLow;") !== -1 &&
        src.indexOf("uniform vec3 uReliefHigh;") !== -1 &&
        src.indexOf("computeGraticuleMix") !== -1) ||
      src.indexOf("uLandColor") !== -1 ||
      src.indexOf("uElevTex") !== -1
    ) {
      var patchedLand = src.replace(
        "void main() {",
        gobFranceMaskGLSL + "\nvoid main() {"
      );
      // Neutralise tout spot circulaire pré-existant pour conserver le basalte pur
      patchedLand = patchedLand.replace(
        /vec3 franceCenter = normalize[\s\S]*?color \+= uReliefHigh \* \(0\.20 \* franceSpot\);/,
        ""
      );
      var landHighlightBlock = [
        "    float frMask = computeFranceMask(vUnitPos);",
        "    vec3 frTone = color * 1.24 + vec3(0.012, 0.018, 0.028) * (0.5 + 0.5 * lit);",
        "    vec3 worldDimmed = color * 0.22;",
        "    color = mix(worldDimmed, frTone, frMask);"
      ].join("\n");

      if (patchedLand.indexOf("float introDawn = 1.0;") !== -1) {
        patchedLand = patchedLand.replace(
          "float introDawn = 1.0;",
          landHighlightBlock + "\n    float introDawn = 1.0;"
        );
      } else {
        patchedLand = patchedLand.replace(
          "gl_FragColor = vec4(max(color, 0.0), 1.0);",
          landHighlightBlock + "\n    gl_FragColor = vec4(max(color, 0.0), 1.0);"
        );
      }
      return patchedLand;
    }

    // 2. Vertex shader des frontières `Em` (country-borders.bin & admin1-borders.bin)
    if (
      src.indexOf("varying float vHorizon;") !== -1 &&
      src.indexOf("vec3 pos = unitP * 1.0012;") !== -1
    ) {
      var patchedBorderVert = "// GOB_FRANCE_PATCHED\n" + src;
      if (patchedBorderVert.indexOf("varying vec3 vUnitPos;") === -1) {
        patchedBorderVert = patchedBorderVert.replace(
          "varying float vHorizon;",
          "varying float vHorizon;\nvarying vec3 vUnitPos;"
        );
      }
      patchedBorderVert = patchedBorderVert.replace(
        "vec3 pos = unitP * 1.0012;",
        "vec3 pos = unitP * 1.0012;\n    vUnitPos = unitP;"
      );
      return patchedBorderVert;
    }

    // 3. Fragment shader des frontières `Dm` — Fines et élégantes, sans trait blanc baveux
    if (
      src.indexOf("uniform vec3 uBorderColor;") !== -1 &&
      src.indexOf("varying float vHorizon;") !== -1
    ) {
      var borderVaryingDecl =
        src.indexOf("varying vec3 vUnitPos;") === -1
          ? "varying float vHorizon;\nvarying vec3 vUnitPos;\n" + gobFranceMaskGLSL
          : "varying float vHorizon;\n" + gobFranceMaskGLSL;
      return src
        .replace("varying float vHorizon;", borderVaryingDecl)
        .replace(
          "gl_FragColor = vec4(uBorderColor, alpha);",
          [
            "float frMask = computeFranceMask(vUnitPos);",
            "    vec3 borderCol = mix(uBorderColor * 0.18, uBorderColor * 1.15, frMask);",
            "    float finalAlpha = clamp(alpha * mix(0.18, 1.20, frMask), 0.0, 1.0);",
            "    gl_FragColor = vec4(borderCol, finalAlpha);"
          ].join("\n")
        );
    }

    // 4. Vertex shader des rivières `Nm` (rivers-lines.bin)
    if (
      src.indexOf("attribute float aRank;") !== -1 &&
      src.indexOf("vec3 pos = unitP * 1.00105;") !== -1
    ) {
      var patchedRiverVert = "// GOB_FRANCE_PATCHED\n" + src;
      if (patchedRiverVert.indexOf("varying vec3 vUnitPos;") === -1) {
        patchedRiverVert = patchedRiverVert.replace(
          "varying float vRank;",
          "varying float vRank;\nvarying vec3 vUnitPos;"
        );
      }
      patchedRiverVert = patchedRiverVert.replace(
        "vec3 pos = unitP * 1.00105;",
        "vec3 pos = unitP * 1.00105;\n    vUnitPos = unitP;"
      );
      return patchedRiverVert;
    }

    // 5. Fragment shader des rivières `Pm` — Basalte sombre discret
    if (
      src.indexOf("uniform vec3 uRiverColor;") !== -1 &&
      src.indexOf("varying float vRank;") !== -1
    ) {
      var riverVaryingDecl =
        src.indexOf("varying vec3 vUnitPos;") === -1
          ? "varying float vRank;\nvarying vec3 vUnitPos;\n" + gobFranceMaskGLSL
          : "varying float vRank;\n" + gobFranceMaskGLSL;
      return src
        .replace("varying float vRank;", riverVaryingDecl)
        .replace(
          "gl_FragColor = vec4(uRiverColor * 0.62, alpha);",
          [
            "float frMask = computeFranceMask(vUnitPos);",
            "    vec3 riverCol = mix(uRiverColor * 0.22, uRiverColor * 0.62, frMask);",
            "    gl_FragColor = vec4(riverCol, alpha * mix(0.22, 1.0, frMask));"
          ].join("\n")
        );
    }

    return src;
  }

  // ==========================================================================
  // 3. ÉTAT MATRICIEL CAMÉRA & CAPTURE WEBGL2 / THREE.JS
  // ==========================================================================
  var defaultVw = typeof global.innerWidth === "number" && global.innerWidth > 0 ? global.innerWidth : 1280;
  var defaultVh = typeof global.innerHeight === "number" && global.innerHeight > 0 ? global.innerHeight : 720;

  var cameraMatricesState = {
    projectionMatrix: makePerspectiveMat4(42, defaultVw / defaultVh, 0.004, 45),
    viewMatrix: makeLookAtViewMat4(FRANCE_CENTER_LAT, FRANCE_CENTER_LON, FRANCE_DEFAULT_DIST),
    projViewMatrix: new Float32Array(16),
    cameraPosition: latLonToXYZ(FRANCE_CENTER_LAT, FRANCE_CENTER_LON, FRANCE_DEFAULT_DIST),
    lat: FRANCE_CENTER_LAT,
    lon: FRANCE_CENTER_LON,
    dist: FRANCE_DEFAULT_DIST,
    altitude: FRANCE_DEFAULT_DIST - GLOBE_RADIUS,
    bearing: 0,
    tiltDeg: 0,
    viewportWidth: defaultVw,
    viewportHeight: defaultVh,
    updatedAt: Date.now(),
  };
  multiplyMat4(
    cameraMatricesState.projectionMatrix,
    cameraMatricesState.viewMatrix,
    cameraMatricesState.projViewMatrix
  );

  global.__GOB_CAMERA_MATRICES__ = cameraMatricesState;

  /**
   * Synchronise `window.__GOB_CAMERA_MATRICES__` depuis l'instance `ctrl` (`eh`)
   */
  function syncCameraMatricesFromController(ctrl) {
    if (!ctrl || !ctrl.camera) return;
    var cam = ctrl.camera;
    if (cam.projectionMatrix && cam.projectionMatrix.elements) {
      cameraMatricesState.projectionMatrix.set(cam.projectionMatrix.elements);
    }
    if (cam.matrixWorldInverse && cam.matrixWorldInverse.elements) {
      cameraMatricesState.viewMatrix.set(cam.matrixWorldInverse.elements);
    }
    multiplyMat4(
      cameraMatricesState.projectionMatrix,
      cameraMatricesState.viewMatrix,
      cameraMatricesState.projViewMatrix
    );
    if (cam.position) {
      cameraMatricesState.cameraPosition.x = cam.position.x;
      cameraMatricesState.cameraPosition.y = cam.position.y;
      cameraMatricesState.cameraPosition.z = cam.position.z;
    } else {
      cameraMatricesState.cameraPosition = extractCameraPosFromViewMatrix(
        cameraMatricesState.viewMatrix
      );
    }
    if (typeof ctrl.currentLat === "number") cameraMatricesState.lat = ctrl.currentLat;
    if (typeof ctrl.currentLon === "number") cameraMatricesState.lon = ctrl.currentLon;
    if (typeof ctrl.currentDist === "number") {
      cameraMatricesState.dist = ctrl.currentDist;
      cameraMatricesState.altitude = Math.max(0.01, ctrl.currentDist - GLOBE_RADIUS);
    }
    if (typeof ctrl.currentBearing === "number") cameraMatricesState.bearing = ctrl.currentBearing;
    if (typeof ctrl.currentTiltDeg === "number") cameraMatricesState.tiltDeg = ctrl.currentTiltDeg;
    if (typeof ctrl.viewWidth === "number" && ctrl.viewWidth > 0) {
      cameraMatricesState.viewportWidth = ctrl.viewWidth;
    } else if (typeof global.innerWidth === "number" && global.innerWidth > 0) {
      cameraMatricesState.viewportWidth = global.innerWidth;
    }
    if (typeof ctrl.viewHeight === "number" && ctrl.viewHeight > 0) {
      cameraMatricesState.viewportHeight = ctrl.viewHeight;
    } else if (typeof global.innerHeight === "number" && global.innerHeight > 0) {
      cameraMatricesState.viewportHeight = global.innerHeight;
    }
    cameraMatricesState.updatedAt = Date.now();
  }

  // Interception WebGL1 & WebGL2 : shaderSource, getUniformLocation, uniformMatrix4fv
  var uniformLocationNames = typeof WeakMap === "function" ? new WeakMap() : null;

  function patchWebGLContextPrototype(Proto) {
    if (!Proto || Proto.__gobPatched) return;
    Proto.__gobPatched = true;

    if (typeof Proto.shaderSource === "function") {
      var origShaderSource = Proto.shaderSource;
      Proto.shaderSource = function (shader, source) {
        var modified = transformShaderSource(source);
        return origShaderSource.call(this, shader, modified);
      };
    }

    if (typeof Proto.getUniformLocation === "function" && uniformLocationNames) {
      var origGetUniformLocation = Proto.getUniformLocation;
      Proto.getUniformLocation = function (program, name) {
        var loc = origGetUniformLocation.call(this, program, name);
        if (loc && typeof name === "string") {
          try {
            uniformLocationNames.set(loc, name);
          } catch (_e) {
            // Ignore
          }
        }
        return loc;
      };
    }

    if (typeof Proto.uniformMatrix4fv === "function" && uniformLocationNames) {
      var origUniformMatrix4fv = Proto.uniformMatrix4fv;
      Proto.uniformMatrix4fv = function (location, transpose, data, srcOffset, srcLength) {
        if (location && data && data.length >= 16) {
          var uName = uniformLocationNames.get(location);
          if (uName === "projectionMatrix" || uName === "viewMatrix") {
            var offset = srcOffset || 0;
            if (offset === 0 && data.length === 16) {
              cameraMatricesState[uName].set(data);
            } else if (data.subarray) {
              cameraMatricesState[uName].set(data.subarray(offset, offset + 16));
            }
            if (uName === "viewMatrix") {
              multiplyMat4(
                cameraMatricesState.projectionMatrix,
                cameraMatricesState.viewMatrix,
                cameraMatricesState.projViewMatrix
              );
              if (!global.__GOB_CONTROLLER__) {
                cameraMatricesState.cameraPosition = extractCameraPosFromViewMatrix(
                  cameraMatricesState.viewMatrix
                );
                var camSph = xyzToLatLon(cameraMatricesState.cameraPosition);
                cameraMatricesState.lat = camSph.lat;
                cameraMatricesState.lon = camSph.lon;
                cameraMatricesState.dist = Math.hypot(
                  cameraMatricesState.cameraPosition.x,
                  cameraMatricesState.cameraPosition.y,
                  cameraMatricesState.cameraPosition.z
                );
                cameraMatricesState.altitude = Math.max(0.01, cameraMatricesState.dist - GLOBE_RADIUS);
                cameraMatricesState.updatedAt = Date.now();
              }
            }
          }
        }
        return origUniformMatrix4fv.apply(this, arguments);
      };
    }
  }

  if (typeof global.WebGL2RenderingContext !== "undefined") {
    patchWebGLContextPrototype(global.WebGL2RenderingContext.prototype);
  }
  if (typeof global.WebGLRenderingContext !== "undefined") {
    patchWebGLContextPrototype(global.WebGLRenderingContext.prototype);
  }

  // ==========================================================================
  // 4. PROJECTION 3D -> 2D ÉCRAN (`window.__GOB_PROJECT_LATLON__`)
  // ==========================================================================
  function projectLatLon(lat, lon, radius) {
    var r = radius !== undefined ? Number(radius) : 1.0022;
    var ctrl = global.__GOB_CONTROLLER__ || global.__GOB_GLOBE_INSTANCE__;
    if (ctrl && ctrl.camera) {
      syncCameraMatricesFromController(ctrl);
    }

    var p = latLonToXYZ(lat, lon, r);
    var invR = 1.0 / (r || 1.0);
    var ux = p.x * invR;
    var uy = p.y * invR;
    var uz = p.z * invR;

    var camPos = cameraMatricesState.cameraPosition;
    var vx = camPos.x - p.x;
    var vy = camPos.y - p.y;
    var vz = camPos.z - p.z;
    var horizonDot = ux * vx + uy * vy + uz * vz;
    var frontFacing = horizonDot > 0.0;

    var pv = cameraMatricesState.projViewMatrix;
    var clipX = pv[0] * p.x + pv[4] * p.y + pv[8]  * p.z + pv[12];
    var clipY = pv[1] * p.x + pv[5] * p.y + pv[9]  * p.z + pv[13];
    var clipZ = pv[2] * p.x + pv[6] * p.y + pv[10] * p.z + pv[14];
    var clipW = pv[3] * p.x + pv[7] * p.y + pv[11] * p.z + pv[15];

    var vw = cameraMatricesState.viewportWidth || defaultVw;
    var vh = cameraMatricesState.viewportHeight || defaultVh;

    if (clipW <= 0.0001) {
      return {
        screenX: -9999,
        screenY: -9999,
        x: p.x,
        y: p.y,
        z: p.z,
        ndcX: 0,
        ndcY: 0,
        ndcZ: 2,
        visible: false,
        depth: clipW,
        horizonDot: horizonDot,
      };
    }

    var invW = 1.0 / clipW;
    var ndcX = clipX * invW;
    var ndcY = clipY * invW;
    var ndcZ = clipZ * invW;

    var screenX = (ndcX * 0.5 + 0.5) * vw;
    var screenY = (-ndcY * 0.5 + 0.5) * vh;

    var inFrustum =
      frontFacing &&
      ndcZ >= -1.0 &&
      ndcZ <= 1.0 &&
      screenX >= -48 &&
      screenX <= vw + 48 &&
      screenY >= -48 &&
      screenY <= vh + 48;

    return {
      screenX: screenX,
      screenY: screenY,
      x: p.x,
      y: p.y,
      z: p.z,
      ndcX: ndcX,
      ndcY: ndcY,
      ndcZ: ndcZ,
      visible: Boolean(inFrustum),
      depth: clipW,
      horizonDot: horizonDot,
    };
  }

  global.__GOB_MATH__ = {
    DEG2RAD: DEG2RAD,
    RAD2DEG: RAD2DEG,
    latLonToXYZ: latLonToXYZ,
    xyzToLatLon: xyzToLatLon,
    multiplyMat4: multiplyMat4,
    extractCameraPosFromViewMatrix: extractCameraPosFromViewMatrix,
    computeFranceMask: computeFranceMaskJS,
  };

  global.__GOB_PROJECT_LATLON__ = projectLatLon;

  // ==========================================================================
  // 5. FILTRE DE COMPAGNIE (`window.__GOB_SET_BRAND_FILTER__`)
  // ==========================================================================
  var BRAND_PALETTES = {
    all: {
      subseaGain: 1.0,
      terrestrialGain: 1.0,
      subseaHex: "#52B2FF",
      deepHex: "#3C93FF",
      terrestrialHex: "#3C93FF",
      pulseHex: "#74CEFF",
      coreHex: "#FFFFFF",
      deep: [0.235, 0.576, 1.00],
      mid: [0.322, 0.698, 1.00],
      terrestrial: [0.235, 0.576, 1.00],
      sheen: [0.455, 0.808, 1.00],
      core: [1.00, 1.00, 1.00],
    },
    tgv_inoui: {
      subseaGain: 1.35,
      terrestrialGain: 0.32,
      subseaHex: "#4DA8FF",
      deepHex: "#2868E8",
      terrestrialHex: "#2868E8",
      pulseHex: "#8AD4FF",
      coreHex: "#F4FAFF",
      deep: [0.157, 0.408, 0.910],
      mid: [0.302, 0.659, 1.00],
      terrestrial: [0.157, 0.408, 0.910],
      sheen: [0.541, 0.831, 1.00],
      core: [0.957, 0.980, 1.00],
    },
    ouigo: {
      subseaGain: 1.35,
      terrestrialGain: 0.32,
      subseaHex: "#1EC8FF",
      deepHex: "#0C8EE0",
      terrestrialHex: "#E84AA8",
      pulseHex: "#F06CC8",
      coreHex: "#FFF2FC",
      deep: [0.047, 0.557, 0.878],
      mid: [0.118, 0.784, 1.00],
      terrestrial: [0.910, 0.290, 0.659],
      sheen: [0.941, 0.424, 0.784],
      core: [1.00, 0.949, 0.988],
    },
    eurostar: {
      subseaGain: 1.35,
      terrestrialGain: 0.28,
      subseaHex: "#3E8EFF",
      deepHex: "#1B52B8",
      terrestrialHex: "#E5B84B",
      pulseHex: "#F7D36A",
      coreHex: "#FFFBE8",
      deep: [0.106, 0.322, 0.722],
      mid: [0.243, 0.557, 1.00],
      terrestrial: [0.898, 0.722, 0.294],
      sheen: [0.969, 0.827, 0.416],
      core: [1.00, 0.984, 0.910],
    },
    lyria: {
      subseaGain: 1.35,
      terrestrialGain: 0.28,
      subseaHex: "#EB4454",
      deepHex: "#B52032",
      terrestrialHex: "#D63848",
      pulseHex: "#FF8C7A",
      coreHex: "#FFF4F2",
      deep: [0.710, 0.125, 0.196],
      mid: [0.922, 0.267, 0.329],
      terrestrial: [0.839, 0.220, 0.282],
      sheen: [1.00, 0.549, 0.478],
      core: [1.00, 0.957, 0.949],
    },
    intercites: {
      subseaGain: 0.42,
      terrestrialGain: 1.45,
      subseaHex: "#24BDB8",
      deepHex: "#127D84",
      terrestrialHex: "#2ED4C6",
      pulseHex: "#6CF0E2",
      coreHex: "#ECFFFC",
      deep: [0.071, 0.490, 0.518],
      mid: [0.141, 0.741, 0.722],
      terrestrial: [0.180, 0.831, 0.776],
      sheen: [0.424, 0.941, 0.886],
      core: [0.925, 1.00, 0.988],
    },
    ter: {
      subseaGain: 0.42,
      terrestrialGain: 1.45,
      subseaHex: "#48A8FC",
      deepHex: "#226AD4",
      terrestrialHex: "#58B8FF",
      pulseHex: "#8CD4FF",
      coreHex: "#F0F8FF",
      deep: [0.133, 0.416, 0.831],
      mid: [0.282, 0.659, 0.988],
      terrestrial: [0.345, 0.722, 1.00],
      sheen: [0.549, 0.831, 1.00],
      core: [0.941, 0.973, 1.00],
    },
  };

  var brandFilterState = {
    activeBrand: "all",
    hasCustomSelection: false,
    targetSubseaGain: 1.0,
    targetTerrestrialGain: 1.0,
    currentSubseaGain: 1.0,
    currentTerrestrialGain: 1.0,
    targetDeep: BRAND_PALETTES.all.deep.slice(),
    targetMid: BRAND_PALETTES.all.mid.slice(),
    targetTerrestrial: BRAND_PALETTES.all.terrestrial.slice(),
    targetSheen: BRAND_PALETTES.all.sheen.slice(),
    targetCore: BRAND_PALETTES.all.core.slice(),
  };

  function normalizeBrandId(rawBrandId) {
    if (!rawBrandId) return "all";
    var s = String(rawBrandId)
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "_");
    if (s === "all" || s === "tous" || s === "toutes") return "all";
    if (s.indexOf("inoui") !== -1 || s === "tgv") return "tgv_inoui";
    if (s.indexOf("ouigo") !== -1) return "ouigo";
    if (s.indexOf("eurostar") !== -1 || s.indexOf("thalys") !== -1) return "eurostar";
    if (s.indexOf("lyria") !== -1) return "lyria";
    if (s.indexOf("intercite") !== -1) return "intercites";
    if (s.indexOf("ter") !== -1 || s.indexOf("regional") !== -1) return "ter";
    return "all";
  }

  function srgbToLinearChannel(c) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function lerpColorUniform(uniformObj, targetSrgbArray, alpha) {
    if (!uniformObj || !uniformObj.value || !targetSrgbArray) return;
    var c = uniformObj.value;
    if (typeof c.r === "number" && typeof c.g === "number" && typeof c.b === "number") {
      var tr = srgbToLinearChannel(targetSrgbArray[0]);
      var tg = srgbToLinearChannel(targetSrgbArray[1]);
      var tb = srgbToLinearChannel(targetSrgbArray[2]);
      c.r += (tr - c.r) * alpha;
      c.g += (tg - c.g) * alpha;
      c.b += (tb - c.b) * alpha;
    }
  }

  function createColorStub(r, g, b) {
    return {
      r: r,
      g: g,
      b: b,
      setRGB: function (nr, ng, nb) {
        this.r = nr;
        this.g = ng;
        this.b = nb;
        return this;
      },
      set: function (hexOrVal) {
        if (typeof hexOrVal === "number") {
          this.r = srgbToLinearChannel(((hexOrVal >> 16) & 255) / 255);
          this.g = srgbToLinearChannel(((hexOrVal >> 8) & 255) / 255);
          this.b = srgbToLinearChannel((hexOrVal & 255) / 255);
        }
        return this;
      },
    };
  }

  function ensureRailMaterialsOnController(ctrl) {
    if (!ctrl || !ctrl.webMat || !ctrl.webMat.uniforms) return;
    var u = ctrl.webMat.uniforms;

    // Assure la présence des uniforms attendus sur webMat sans dénaturer le shader natif
    if (!u.uTerrestrialColor) {
      u.uTerrestrialColor = {
        value: createColorStub(
          u.uSubseaDeepColor && u.uSubseaDeepColor.value ? u.uSubseaDeepColor.value.r : 0.08,
          u.uSubseaDeepColor && u.uSubseaDeepColor.value ? u.uSubseaDeepColor.value.g : 0.29,
          u.uSubseaDeepColor && u.uSubseaDeepColor.value ? u.uSubseaDeepColor.value.b : 1.0
        ),
      };
    }
    if (!u.uPulseColor) {
      u.uPulseColor = {
        value: createColorStub(
          u.uSheenColor && u.uSheenColor.value ? u.uSheenColor.value.r : 0.18,
          u.uSheenColor && u.uSheenColor.value ? u.uSheenColor.value.g : 0.62,
          u.uSheenColor && u.uSheenColor.value ? u.uSheenColor.value.b : 1.0
        ),
      };
    }

    if (ctrl.__gobMaterialsAttached) return;
    ctrl.__gobMaterialsAttached = true;

    if (!ctrl.subseaMat) {
      ctrl.subseaMat = {
        uniforms: {
          uDeepColor: u.uSubseaDeepColor || { value: createColorStub(0.08, 0.29, 1.0) },
          uMidColor: u.uSubseaColor || { value: createColorStub(0.10, 0.45, 1.0) },
          uSheenColor: u.uSheenColor || { value: createColorStub(0.18, 0.62, 1.0) },
          uCoreColor: u.uCoreColor || { value: createColorStub(1.0, 1.0, 1.0) },
        },
      };
    }

    if (!ctrl.terrestrialMat) {
      ctrl.terrestrialMat = {
        uniforms: {
          uDeepColor: u.uTerrestrialColor,
          uMidColor: u.uSubseaColor || { value: createColorStub(0.10, 0.45, 1.0) },
          uSheenColor: u.uPulseColor,
          uCoreColor: u.uCoreColor || { value: createColorStub(1.0, 1.0, 1.0) },
        },
      };
    }
  }

  /**
   * Ajuste subtilement les couleurs de `webMat` (`uSubseaColor`, `uTerrestrialColor`, `uPulseColor`, etc.)
   * aux couleurs officielles de la compagnie sélectionnée et émet `gob:brand-filter-changed`,
   * sans couper ni réinitialiser la caméra ou la cinématique d'intro.
   */
  function setBrandFilter(brandId, opts) {
    var normalized = normalizeBrandId(brandId);
    var palette = BRAND_PALETTES[normalized] || BRAND_PALETTES.all;

    brandFilterState.activeBrand = normalized;
    brandFilterState.hasCustomSelection = true;
    brandFilterState.targetSubseaGain = palette.subseaGain;
    brandFilterState.targetTerrestrialGain = palette.terrestrialGain;
    brandFilterState.targetDeep = palette.deep.slice();
    brandFilterState.targetMid = palette.mid.slice();
    brandFilterState.targetTerrestrial = palette.terrestrial.slice();
    brandFilterState.targetSheen = palette.sheen.slice();
    brandFilterState.targetCore = palette.core.slice();

    var ctrl = global.__GOB_CONTROLLER__ || global.__GOB_GLOBE_INSTANCE__;
    if (ctrl) {
      ensureRailMaterialsOnController(ctrl);
      if (ctrl.webMat && ctrl.webMat.uniforms) {
        var u = ctrl.webMat.uniforms;
        if (u.uSubseaGain && ctrl.highlightedLayer === null) {
          u.uSubseaGain.value = palette.subseaGain;
        }
        if (u.uTerrestrialGain && ctrl.highlightedLayer === null) {
          u.uTerrestrialGain.value = palette.terrestrialGain;
        }
        lerpColorUniform(u.uSubseaDeepColor, brandFilterState.targetDeep, 0.65);
        lerpColorUniform(u.uSubseaColor, brandFilterState.targetMid, 0.65);
        lerpColorUniform(u.uTerrestrialColor, brandFilterState.targetTerrestrial, 0.65);
        lerpColorUniform(u.uPulseColor, brandFilterState.targetSheen, 0.65);
        lerpColorUniform(u.uSheenColor, brandFilterState.targetSheen, 0.65);
        lerpColorUniform(u.uCoreColor, brandFilterState.targetCore, 0.65);
      }
      if (typeof ctrl.scheduleNextFrame === "function") {
        ctrl.scheduleNextFrame();
      }
    }

    var eventDetail = Object.assign(
      {
        brand: normalized,
        brandId: normalized,
        subseaGain: palette.subseaGain,
        terrestrialGain: palette.terrestrialGain,
      },
      opts || {}
    );

    if (typeof global.CustomEvent === "function" && typeof global.dispatchEvent === "function") {
      try {
        global.dispatchEvent(
          new global.CustomEvent("gob:brand-filter-changed", {
            detail: eventDetail,
          })
        );
      } catch (_e) {
        // Ignore
      }
    }

    return eventDetail;
  }

  /**
   * Conservé pour compatibilité API externe mais ne coupe JAMAIS la cinématique d'intro
   * ni la position caméra.
   */
  function triggerParisIrrigation() {
    var ctrl = global.__GOB_CONTROLLER__ || global.__GOB_GLOBE_INSTANCE__;
    if (ctrl && typeof ctrl.scheduleNextFrame === "function") {
      ctrl.scheduleNextFrame();
    }
    return true;
  }

  global.__GOB_TRIGGER_PARIS_IRRIGATION__ = triggerParisIrrigation;
  global.__GOB_SET_BRAND_FILTER__ = setBrandFilter;

  // ==========================================================================
  // 6. INTERCEPTION DOUCE DU CONTRÔLEUR THREE.JS `eh` (`window.__GOB_CONTROLLER__`)
  // ==========================================================================
  function applyBrandStep(ctrl, dtSec) {
    if (!ctrl || !brandFilterState.hasCustomSelection) return;
    var dt = clamp(Number(dtSec) || 0.016, 0.001, 0.1);
    var lerpAlpha = clamp(1.0 - Math.exp(-dt * 8.0), 0.04, 1.0);

    // Si l'utilisateur ne survole pas une couche spécifique dans la légende,
    // ajuste doucement la balance LGV / RFN selon la compagnie choisie.
    if (ctrl.highlightedLayer === null && brandFilterState.activeBrand !== "all") {
      brandFilterState.currentSubseaGain +=
        (brandFilterState.targetSubseaGain - brandFilterState.currentSubseaGain) * lerpAlpha;
      brandFilterState.currentTerrestrialGain +=
        (brandFilterState.targetTerrestrialGain - brandFilterState.currentTerrestrialGain) * lerpAlpha;

      ctrl.subseaGain = brandFilterState.currentSubseaGain;
      ctrl.terrestrialGain = brandFilterState.currentTerrestrialGain;

      if (ctrl.webMat && ctrl.webMat.uniforms) {
        if (ctrl.webMat.uniforms.uSubseaGain) {
          ctrl.webMat.uniforms.uSubseaGain.value = ctrl.subseaGain;
        }
        if (ctrl.webMat.uniforms.uTerrestrialGain) {
          ctrl.webMat.uniforms.uTerrestrialGain.value = ctrl.terrestrialGain;
        }
      }
    }

    if (ctrl.webMat && ctrl.webMat.uniforms) {
      var u = ctrl.webMat.uniforms;
      lerpColorUniform(u.uSubseaDeepColor, brandFilterState.targetDeep, lerpAlpha);
      lerpColorUniform(u.uSubseaColor, brandFilterState.targetMid, lerpAlpha);
      lerpColorUniform(u.uTerrestrialColor, brandFilterState.targetTerrestrial, lerpAlpha);
      lerpColorUniform(u.uPulseColor, brandFilterState.targetSheen, lerpAlpha);
      lerpColorUniform(u.uSheenColor, brandFilterState.targetSheen, lerpAlpha);
      lerpColorUniform(u.uCoreColor, brandFilterState.targetCore, lerpAlpha);
      lerpColorUniform(u.uIgniteColor, brandFilterState.targetMid, lerpAlpha);
      lerpColorUniform(u.uIgniteDeepColor, brandFilterState.targetDeep, lerpAlpha);
    }

    if (ctrl.ribbonMat && ctrl.ribbonMat.uniforms) {
      lerpColorUniform(ctrl.ribbonMat.uniforms.uDeepColor, brandFilterState.targetDeep, lerpAlpha);
      lerpColorUniform(ctrl.ribbonMat.uniforms.uMidColor, brandFilterState.targetMid, lerpAlpha);
      lerpColorUniform(ctrl.ribbonMat.uniforms.uSheenColor, brandFilterState.targetSheen, lerpAlpha);
      lerpColorUniform(ctrl.ribbonMat.uniforms.uCoreColor, brandFilterState.targetCore, lerpAlpha);
    }

    if (ctrl.pulseBloomMat && ctrl.pulseBloomMat.uniforms) {
      lerpColorUniform(ctrl.pulseBloomMat.uniforms.uDeepColor, brandFilterState.targetDeep, lerpAlpha);
      lerpColorUniform(ctrl.pulseBloomMat.uniforms.uMidColor, brandFilterState.targetMid, lerpAlpha);
      lerpColorUniform(ctrl.pulseBloomMat.uniforms.uSheenColor, brandFilterState.targetSheen, lerpAlpha);
      lerpColorUniform(ctrl.pulseBloomMat.uniforms.uCoreColor, brandFilterState.targetCore, lerpAlpha);
    }
  }

  /**
   * Attache le contrôleur Three.js `eh` sans JAMAIS modifier `introPhase`, `introCamActive`,
   * `currentLat`, `currentLon`, `currentDist`, `introStartLat`, `introStartLon`, `introStartDist`
   * afin de laisser `index-trains.js` exécuter sa vraie cinématique d'ouverture native.
   */
  function attachGobController(ctrl) {
    if (!ctrl || ctrl.__gobControllerPatched) return;
    ctrl.__gobControllerPatched = true;

    global.__GOB_CONTROLLER__ = ctrl;
    if (!global.__GOB_GLOBE_INSTANCE__) {
      global.__GOB_GLOBE_INSTANCE__ = ctrl;
    }

    // Wrap updateCameraTransform uniquement pour synchroniser les matrices de projection 2D/3D
    if (typeof ctrl.updateCameraTransform === "function" && !ctrl.updateCameraTransform.__gobWrapped) {
      var origUpdateCam = ctrl.updateCameraTransform;
      var wrappedUpdateCam = function () {
        var res = origUpdateCam.apply(this, arguments);
        ensureRailMaterialsOnController(this);
        syncCameraMatricesFromController(this);
        return res;
      };
      wrappedUpdateCam.__gobWrapped = true;
      ctrl.updateCameraTransform = wrappedUpdateCam;
    }

    // Wrap animate pour synchroniser les couleurs de compagnie et les matrices caméra
    if (typeof ctrl.animate === "function" && !ctrl.animate.__gobWrapped) {
      var origAnimate = ctrl.animate;
      var lastFrameTimeMs = 0;
      var wrappedAnimate = function (nowMs) {
        var dtSec = lastFrameTimeMs > 0 && typeof nowMs === "number"
          ? clamp((nowMs - lastFrameTimeMs) * 0.001, 0.001, 0.05)
          : 0.016;
        if (typeof nowMs === "number") {
          lastFrameTimeMs = nowMs;
        }
        var res = origAnimate.apply(this, arguments);
        ensureRailMaterialsOnController(this);
        applyBrandStep(this, dtSec);
        syncCameraMatricesFromController(this);
        return res;
      };
      wrappedAnimate.__gobWrapped = true;
      ctrl.animate = wrappedAnimate;
    }

    var finalizeAttach = function () {
      ensureRailMaterialsOnController(ctrl);
      syncCameraMatricesFromController(ctrl);
      if (typeof global.CustomEvent === "function" && typeof global.dispatchEvent === "function") {
        try {
          global.dispatchEvent(
            new global.CustomEvent("gob:controller-ready", {
              detail: { controller: ctrl },
            })
          );
        } catch (_e) {
          // Ignore
        }
      }
    };

    if (typeof queueMicrotask === "function") {
      queueMicrotask(finalizeAttach);
    } else {
      setTimeout(finalizeAttach, 0);
    }
  }

  // Hook sur Object.prototype.earthMat pour intercepter l'instanciation de `eh`
  try {
    Object.defineProperty(Object.prototype, "earthMat", {
      configurable: true,
      enumerable: false,
      get: function () {
        return undefined;
      },
      set: function (val) {
        Object.defineProperty(this, "earthMat", {
          value: val,
          writable: true,
          configurable: true,
          enumerable: true,
        });
        if (this && this.scene && this.camera) {
          attachGobController(this);
        }
      },
    });
  } catch (_e) {
    // Ignore si Object.prototype est gelé
  }

  // ==========================================================================
  // 7. MÉTHODES DE NAVIGATION CAMÉRA MANUELLE (`__GOB_FLY_TO__`, `__GOB_VIEW_WORLD__`, `__GOB_VIEW_FRANCE__`)
  // ==========================================================================
  function flyToLatLon(lat, lon, dist, opts) {
    var options = opts || {};
    var targetLat = clamp(Number(lat) || FRANCE_CENTER_LAT, -78.0, 78.0);
    var targetLon = Number(lon);
    if (!Number.isFinite(targetLon)) targetLon = FRANCE_CENTER_LON;
    var targetDist = clamp(dist !== undefined ? Number(dist) : FRANCE_DEFAULT_DIST, MIN_DIST, MAX_DIST);

    var ctrl = global.__GOB_CONTROLLER__ || global.__GOB_GLOBE_INSTANCE__;
    if (ctrl) {
      ctrl.introPhase = "done";
      ctrl.introCamActive = false;
      ctrl.awaitingRouteSettle = false;
      if (ctrl.renderer && ctrl.renderer.domElement && ctrl.renderer.domElement.style) {
        ctrl.renderer.domElement.style.cursor = "grab";
      }
      if (typeof ctrl.applyIntroUniforms === "function") {
        try {
          ctrl.applyIntroUniforms(99, true, 1);
        } catch (_e) {
          // Ignore
        }
      }

      var baseLon = typeof ctrl.currentLon === "number" ? ctrl.currentLon : FRANCE_CENTER_LON;
      var dLon = (((targetLon - baseLon) % 360.0) + 540.0) % 360.0 - 180.0;
      ctrl.targetLon = baseLon + dLon;
      ctrl.targetLat = targetLat;
      ctrl.targetDist = targetDist;
      ctrl.velLat = 0;
      ctrl.velLon = 0;

      if (options.bearing !== undefined && Number.isFinite(Number(options.bearing))) {
        ctrl.targetBearing = Number(options.bearing);
      }
      if (options.tiltDeg !== undefined && Number.isFinite(Number(options.tiltDeg))) {
        ctrl.manualTiltOffset = 0;
        ctrl.targetTiltDeg = clamp(Number(options.tiltDeg), 0, 62);
      }

      if (options.instant) {
        ctrl.currentLat = ctrl.targetLat;
        ctrl.currentLon = ctrl.targetLon;
        ctrl.currentDist = ctrl.targetDist;
        if (options.bearing !== undefined) ctrl.currentBearing = ctrl.targetBearing;
        if (typeof ctrl.updateCameraTransform === "function") {
          ctrl.updateCameraTransform();
        }
      }
      if (typeof ctrl.scheduleNextFrame === "function") {
        ctrl.scheduleNextFrame();
      }
      syncCameraMatricesFromController(ctrl);
      return true;
    }

    cameraMatricesState.lat = targetLat;
    cameraMatricesState.lon = targetLon;
    cameraMatricesState.dist = targetDist;
    cameraMatricesState.altitude = Math.max(0.01, targetDist - GLOBE_RADIUS);
    makeLookAtViewMat4(targetLat, targetLon, targetDist, cameraMatricesState.viewMatrix);
    multiplyMat4(
      cameraMatricesState.projectionMatrix,
      cameraMatricesState.viewMatrix,
      cameraMatricesState.projViewMatrix
    );
    cameraMatricesState.cameraPosition = latLonToXYZ(targetLat, targetLon, targetDist);
    cameraMatricesState.updatedAt = Date.now();
    return false;
  }

  function viewWorld(opts) {
    return flyToLatLon(45.5, 2.5, 2.38, Object.assign({ bearing: 0 }, opts || {}));
  }

  function viewFrance(opts) {
    return flyToLatLon(FRANCE_CENTER_LAT, FRANCE_CENTER_LON, FRANCE_DEFAULT_DIST, Object.assign({ bearing: 0 }, opts || {}));
  }

  global.__GOB_FLY_TO__ = flyToLatLon;
  global.__GOB_VIEW_WORLD__ = viewWorld;
  global.__GOB_VIEW_FRANCE__ = viewFrance;
})(typeof window !== "undefined" ? window : globalThis);
