#!/usr/bin/env node
/**
 * scripts/build-globe-france.mjs
 *
 * Décode les fichiers binaires géographiques originaux de mirror-original/data/
 * (land-mesh.bin, lakes-mesh.bin, country-borders.bin, rivers-lines.bin, admin1-borders.bin)
 * au format binaire exact (Little-Endian) attendu par setBaseGeometry dans index-DTLCJOtM.js,
 * enrichit le globe avec les contours haute définition de la France, des 13 régions
 * administratives et des grands fleuves français (Seine, Loire, Rhône, Garonne, Rhin + affluents),
 * et génère tous les fichiers dans public/data/globe/ ainsi que france-contours.json.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const MIRROR_DATA_DIR = path.join(ROOT_DIR, "mirror-original", "data");
const OUT_GLOBE_DIR = path.join(ROOT_DIR, "public", "data", "globe");

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const GLOBE_RADIUS = 1.0;

/**
 * Convertit (lat, lon) en degrés vers [x, y, z] sur la sphère de rayon r (défaut 1.0)
 * Formule exacte de Jm() dans index-DTLCJOtM.js
 */
export function latLonToVec3(lat, lon, r = GLOBE_RADIUS) {
  const phi = (lon + 180) * DEG2RAD;
  const theta = (90 - lat) * DEG2RAD;
  const sinTheta = Math.sin(theta);
  return [
    -r * sinTheta * Math.cos(phi),
     r * Math.cos(theta),
     r * sinTheta * Math.sin(phi),
  ];
}

/**
 * Convertit [x, y, z] sur la sphère vers { lat, lon } en degrés
 * Formule exacte de Ym() dans index-DTLCJOtM.js
 */
export function vec3ToLatLon(x, y, z) {
  const len = Math.hypot(x, y, z) || 1;
  const ny = Math.max(-1, Math.min(1, y / len));
  const lat = Math.asin(ny) * RAD2DEG;
  let lon = Math.atan2(z / len, -x / len) * RAD2DEG - 180;
  while (lon < -180) lon += 360;
  while (lon > 180) lon -= 360;
  return { lat, lon };
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

function round4(n) {
  return Math.round(n * 1e4) / 1e4;
}

/**
 * Subdivise une polyligne [[lon, lat], ...] avec un pas maximal maxStepDeg en degrés
 */
function subdividePolylineLonLat(coords, closed = false, maxStepDeg = 0.12) {
  if (!Array.isArray(coords) || coords.length < 2) return [];
  const pts = closed ? [...coords, coords[0]] : coords;
  const segments = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [lon0, lat0] = pts[i];
    const [lon1, lat1] = pts[i + 1];
    const dLon = lon1 - lon0;
    const dLat = lat1 - lat0;
    const dist = Math.hypot(dLon, dLat);
    if (dist < 1e-6) continue;
    const steps = Math.max(1, Math.ceil(dist / maxStepDeg));
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;
      segments.push([
        [lon0 + dLon * t0, lat0 + dLat * t0],
        [lon0 + dLon * t1, lat0 + dLat * t1],
      ]);
    }
  }
  return segments;
}

/**
 * Test point-in-polygon (ray casting) pour un point (lon, lat) et un anneau [[lon, lat], ...]
 */
export function pointInPolygon(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Distance minimale en degrés d'un point (lon, lat) aux segments d'un polygone
 */
function distToPolygonSegments(lon, lat, ring) {
  let minD2 = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((lon - x1) * dx + (lat - y1) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = x1 + t * dx;
    const py = y1 + t * dy;
    const d2 = (lon - px) * (lon - px) + (lat - py) * (lat - py);
    if (d2 < minD2) minD2 = d2;
  }
  return Math.sqrt(minD2);
}

// ============================================================================
// 1. POLYGONES HAUTE PRÉCISION DE LA FRANCE MÉTROPOLITAINE ET DE LA CORSE
// ============================================================================

export const FRANCE_METROPOLE_POLYGON = [
  // Nord / Manche : Dunkerque -> Calais -> Baie de Somme -> Dieppe -> Le Havre
  [2.545, 51.089], [2.368, 51.054], [2.105, 51.014], [1.856, 50.965],
  [1.658, 50.873], [1.584, 50.725], [1.592, 50.521], [1.556, 50.365],
  [1.622, 50.215], [1.468, 50.095], [1.078, 49.932], [0.708, 49.865],
  [0.382, 49.762], [0.168, 49.655], [0.095, 49.492], [0.225, 49.428],
  // Normandie / Cotentin / Mont-Saint-Michel
  [0.052, 49.362], [-0.365, 49.298], [-0.852, 49.358], [-1.185, 49.452],
  [-1.265, 49.685], [-1.598, 49.662], [-1.938, 49.718], [-1.855, 49.485],
  [-1.712, 49.285], [-1.592, 49.025], [-1.565, 48.665], [-1.515, 48.635],
  [-1.785, 48.685], [-2.025, 48.652], [-2.312, 48.665], [-2.562, 48.555],
  [-2.742, 48.545], [-3.015, 48.805], [-3.295, 48.862], [-3.585, 48.782],
  // Bretagne Nord -> Brest -> Pointe du Raz -> Bretagne Sud -> Quiberon
  [-3.825, 48.725], [-4.085, 48.685], [-4.455, 48.625], [-4.775, 48.515],
  [-4.795, 48.405], [-4.495, 48.385], [-4.325, 48.315], [-4.595, 48.215],
  [-4.345, 48.125], [-4.735, 48.038], [-4.525, 47.925], [-4.365, 47.795],
  [-4.125, 47.785], [-3.915, 47.825], [-3.625, 47.765], [-3.385, 47.715],
  [-3.125, 47.485], [-3.025, 47.565], [-2.765, 47.515], [-2.525, 47.425],
  // Estuaire de la Loire -> Vendée -> Charente-Maritime -> Estuaire de la Gironde
  [-2.445, 47.295], [-2.165, 47.275], [-2.185, 47.125], [-2.065, 46.965],
  [-2.155, 46.795], [-1.955, 46.635], [-1.795, 46.495], [-1.565, 46.385],
  [-1.225, 46.295], [-1.165, 46.155], [-1.145, 45.985], [-1.245, 45.795],
  [-1.065, 45.625], [-0.925, 45.465], [-1.155, 45.555],
  // Côte d'Argent (Médoc -> Arcachon -> Landes -> Pays Basque / Hendaye)
  [-1.215, 45.185], [-1.245, 44.785], [-1.185, 44.655], [-1.265, 44.545],
  [-1.315, 44.185], [-1.395, 43.825], [-1.465, 43.595], [-1.555, 43.485],
  [-1.785, 43.372],
  // Pyrénées (Hendaye -> Pau/Gavarnie -> Andorre -> Cerbère)
  [-1.635, 43.275], [-1.325, 43.085], [-0.985, 42.965], [-0.545, 42.795],
  [-0.125, 42.725], [0.165, 42.695], [0.645, 42.695], [0.985, 42.795],
  [1.445, 42.605], [1.735, 42.565], [1.985, 42.445], [2.335, 42.365],
  [2.545, 42.345], [2.885, 42.465], [3.168, 42.435],
  // Méditerranée : Roussillon -> Golfe du Lion -> Camargue -> Marseille -> Côte d'Azur -> Menton
  [3.045, 42.725], [3.045, 43.025], [3.235, 43.245], [3.525, 43.315],
  [3.885, 43.525], [4.165, 43.545], [4.425, 43.455], [4.655, 43.345],
  [4.885, 43.385], [5.125, 43.335], [5.365, 43.295], [5.585, 43.185],
  [5.855, 43.085], [6.155, 43.085], [6.425, 43.155], [6.655, 43.255],
  [6.885, 43.425], [7.025, 43.545], [7.265, 43.695], [7.528, 43.782],
  // Frontière italienne (Alpes du Sud -> Queyras -> Mont Cenis -> Mont Blanc)
  [7.495, 43.965], [7.635, 44.115], [7.385, 44.185], [7.045, 44.255],
  [6.865, 44.425], [6.965, 44.655], [7.005, 44.785], [6.765, 44.915],
  [6.635, 45.115], [6.885, 45.185], [7.095, 45.265], [7.045, 45.465],
  [6.805, 45.645], [6.805, 45.785], [6.865, 45.835], [7.035, 45.925],
  // Frontière suisse (Chablais -> Léman -> Genève -> Jura -> Bâle)
  [6.845, 46.085], [6.805, 46.245], [6.805, 46.395], [6.495, 46.405],
  [6.245, 46.325], [6.125, 46.205], [5.955, 46.135], [6.025, 46.325],
  [6.155, 46.485], [6.455, 46.795], [6.625, 47.025], [6.895, 47.185],
  [7.045, 47.345], [7.185, 47.445], [7.365, 47.445], [7.588, 47.589],
  // Frontière allemande (Rhin alsacien -> Lauterbourg -> Sarre / Moselle)
  [7.565, 47.795], [7.585, 48.035], [7.725, 48.325], [7.845, 48.585],
  [8.025, 48.815], [8.232, 48.968], [7.935, 49.045], [7.625, 49.115],
  [7.365, 49.165], [7.045, 49.185], [6.825, 49.185], [6.635, 49.365],
  [6.368, 49.469],
  // Frontière luxembourgeoise et belge (Thionville -> Longwy -> Ardennes -> Maubeuge -> Lille -> Dunkerque)
  [6.125, 49.495], [5.815, 49.545], [5.485, 49.625], [5.235, 49.635],
  [4.965, 49.765], [4.855, 50.085], [4.765, 50.155], [4.465, 49.985],
  [4.155, 50.065], [4.165, 50.325], [3.785, 50.355], [3.565, 50.505],
  [3.245, 50.695], [3.125, 50.785], [2.825, 50.735], [2.645, 50.855],
  [2.545, 51.089],
];

export const FRANCE_CORSE_POLYGON = [
  [9.412, 43.008], [9.468, 42.845], [9.455, 42.685], [9.535, 42.425],
  [9.555, 42.155], [9.405, 41.985], [9.395, 41.755], [9.365, 41.585],
  [9.265, 41.445], [9.162, 41.368], [9.015, 41.435], [8.865, 41.555],
  [8.755, 41.695], [8.645, 41.845], [8.595, 41.935], [8.655, 42.065],
  [8.545, 42.245], [8.555, 42.385], [8.695, 42.545], [8.765, 42.585],
  [8.945, 42.655], [9.145, 42.695], [9.295, 42.735], [9.335, 42.885],
  [9.412, 43.008],
];

/**
 * Indique si (lat, lon) se trouve en France (Métropole ou Corse)
 * Inclut une légère tolérance côtière (0.09°) pour capturer les triangles côtiers de land-mesh.bin
 */
export function isPointInFrance(lat, lon) {
  // Corse
  if (lat >= 41.3 && lat <= 43.1 && lon >= 8.45 && lon <= 9.65) {
    if (pointInPolygon(lon, lat, FRANCE_CORSE_POLYGON)) return true;
    if (distToPolygonSegments(lon, lat, FRANCE_CORSE_POLYGON) <= 0.08) return true;
  }
  // Métropole
  if (lat >= 42.25 && lat <= 51.15 && lon >= -5.0 && lon <= 8.3) {
    if (pointInPolygon(lon, lat, FRANCE_METROPOLE_POLYGON)) return true;
    // Tolérance uniquement sur les façades maritimes (pas sur les frontières terrestres)
    const isCoastalZone =
      lon < 1.75 || // Manche & Atlantique
      (lat < 43.75 && lon >= 2.9 && lon <= 7.4); // Méditerranée
    if (isCoastalZone && distToPolygonSegments(lon, lat, FRANCE_METROPOLE_POLYGON) <= 0.08) {
      return true;
    }
  }
  return false;
}

// ============================================================================
// 2. LES 13 RÉGIONS ADMINISTRATIVES FRANÇAISES
// ============================================================================

export const FRANCE_REGIONS = [
  {
    id: "HDF",
    codeInsee: "32",
    name: "Hauts-de-France",
    capital: "Lille",
    center: [2.78, 49.98],
    bbox: { minLon: 1.38, minLat: 48.84, maxLon: 4.25, maxLat: 51.09 },
    polygon: [
      [2.545, 51.089], [2.105, 51.014], [1.658, 50.873], [1.584, 50.725],
      [1.556, 50.365], [1.468, 50.095], [1.385, 50.065], [1.685, 49.785],
      [1.765, 49.425], [1.785, 49.215], [2.125, 49.185], [2.565, 49.085],
      [3.085, 49.045], [3.385, 48.855], [3.585, 48.945], [3.865, 49.265],
      [4.225, 49.625], [4.245, 49.965], [4.165, 50.325], [3.565, 50.505],
      [3.125, 50.785], [2.645, 50.855], [2.545, 51.089],
    ],
  },
  {
    id: "NOR",
    codeInsee: "28",
    name: "Normandie",
    capital: "Rouen",
    center: [0.15, 49.12],
    bbox: { minLon: -1.94, minLat: 48.18, maxLon: 1.79, maxLat: 50.07 },
    polygon: [
      [1.385, 50.065], [0.708, 49.865], [0.095, 49.492], [-0.365, 49.298],
      [-1.185, 49.452], [-1.265, 49.685], [-1.938, 49.718], [-1.712, 49.285],
      [-1.565, 48.665], [-1.515, 48.635], [-1.385, 48.465], [-0.885, 48.425],
      [-0.125, 48.385], [0.585, 48.225], [0.925, 48.545], [1.465, 48.785],
      [1.645, 49.045], [1.785, 49.215], [1.765, 49.425], [1.685, 49.785],
      [1.385, 50.065],
    ],
  },
  {
    id: "IDF",
    codeInsee: "11",
    name: "Île-de-France",
    capital: "Paris",
    center: [2.35, 48.85],
    bbox: { minLon: 1.45, minLat: 48.12, maxLon: 3.56, maxLat: 49.24 },
    polygon: [
      [1.785, 49.215], [2.125, 49.185], [2.565, 49.085], [3.085, 49.045],
      [3.385, 48.855], [3.525, 48.625], [3.265, 48.365], [2.945, 48.185],
      [2.485, 48.155], [2.045, 48.295], [1.585, 48.585], [1.465, 48.785],
      [1.645, 49.045], [1.785, 49.215],
    ],
  },
  {
    id: "GES",
    codeInsee: "44",
    name: "Grand Est",
    capital: "Strasbourg",
    center: [5.65, 48.68],
    bbox: { minLon: 3.38, minLat: 47.42, maxLon: 8.23, maxLat: 50.16 },
    polygon: [
      [4.245, 49.965], [4.765, 50.155], [4.965, 49.765], [5.485, 49.625],
      [6.125, 49.495], [6.635, 49.365], [7.045, 49.185], [7.625, 49.115],
      [8.232, 48.968], [7.845, 48.585], [7.585, 48.035], [7.588, 47.589],
      [7.185, 47.445], [6.825, 47.685], [6.245, 47.925], [5.785, 47.685],
      [5.245, 47.585], [4.565, 47.925], [3.865, 48.185], [3.525, 48.625],
      [3.385, 48.855], [3.585, 48.945], [3.865, 49.265], [4.225, 49.625],
      [4.245, 49.965],
    ],
  },
  {
    id: "BRE",
    codeInsee: "53",
    name: "Bretagne",
    capital: "Rennes",
    center: [-2.85, 48.18],
    bbox: { minLon: -4.80, minLat: 47.28, maxLon: -1.02, maxLat: 48.87 },
    polygon: [
      [-1.515, 48.635], [-2.025, 48.652], [-2.562, 48.555], [-3.015, 48.805],
      [-3.585, 48.782], [-4.455, 48.625], [-4.795, 48.405], [-4.325, 48.315],
      [-4.735, 48.038], [-4.365, 47.795], [-3.625, 47.765], [-3.125, 47.485],
      [-2.525, 47.425], [-2.445, 47.295], [-2.025, 47.565], [-1.325, 47.695],
      [-1.085, 48.065], [-1.385, 48.465], [-1.515, 48.635],
    ],
  },
  {
    id: "PDL",
    codeInsee: "52",
    name: "Pays de la Loire",
    capital: "Nantes",
    center: [-0.82, 47.48],
    bbox: { minLon: -2.45, minLat: 46.28, maxLon: 0.92, maxLat: 48.56 },
    polygon: [
      [-1.385, 48.465], [-0.885, 48.425], [-0.125, 48.385], [0.585, 48.225],
      [0.865, 47.925], [0.685, 47.625], [0.165, 47.185], [-0.465, 46.985],
      [-0.785, 46.425], [-1.225, 46.295], [-1.795, 46.495], [-2.155, 46.795],
      [-2.165, 47.275], [-2.445, 47.295], [-2.025, 47.565], [-1.325, 47.695],
      [-1.085, 48.065], [-1.385, 48.465],
    ],
  },
  {
    id: "CVL",
    codeInsee: "24",
    name: "Centre-Val de Loire",
    capital: "Orléans",
    center: [1.68, 47.48],
    bbox: { minLon: 0.05, minLat: 46.34, maxLon: 3.12, maxLat: 48.94 },
    polygon: [
      [0.585, 48.225], [0.925, 48.545], [1.465, 48.785], [1.585, 48.585],
      [2.045, 48.295], [2.485, 48.155], [2.945, 48.185], [3.025, 47.685],
      [3.045, 46.845], [2.565, 46.425], [1.685, 46.385], [1.025, 46.585],
      [0.585, 46.965], [0.165, 47.185], [0.685, 47.625], [0.865, 47.925],
      [0.585, 48.225],
    ],
  },
  {
    id: "BFC",
    codeInsee: "27",
    name: "Bourgogne-Franche-Comté",
    capital: "Dijon",
    center: [4.85, 47.25],
    bbox: { minLon: 2.85, minLat: 46.15, maxLon: 7.19, maxLat: 48.40 },
    polygon: [
      [2.945, 48.185], [3.265, 48.365], [3.525, 48.625], [3.865, 48.185],
      [4.565, 47.925], [5.245, 47.585], [5.785, 47.685], [6.245, 47.925],
      [6.825, 47.685], [7.185, 47.445], [6.895, 47.185], [6.455, 46.795],
      [6.025, 46.325], [5.485, 46.345], [4.825, 46.185], [4.025, 46.185],
      [3.685, 46.525], [3.045, 46.845], [3.025, 47.685], [2.945, 48.185],
    ],
  },
  {
    id: "NAQ",
    codeInsee: "75",
    name: "Nouvelle-Aquitaine",
    capital: "Bordeaux",
    center: [0.35, 45.20],
    bbox: { minLon: -1.79, minLat: 42.78, maxLon: 2.61, maxLat: 47.18 },
    polygon: [
      [-1.225, 46.295], [-0.785, 46.425], [-0.465, 46.985], [0.165, 47.185],
      [0.585, 46.965], [1.025, 46.585], [1.685, 46.385], [2.565, 46.425],
      [2.525, 45.685], [2.085, 45.125], [1.385, 44.985], [1.025, 44.485],
      [0.625, 44.045], [0.085, 43.485], [-0.125, 42.725], [-0.545, 42.795],
      [-1.325, 43.085], [-1.785, 43.372], [-1.465, 43.595], [-1.315, 44.185],
      [-1.185, 44.655], [-1.215, 45.185], [-1.155, 45.555], [-1.145, 45.985],
      [-1.225, 46.295],
    ],
  },
  {
    id: "ARA",
    codeInsee: "84",
    name: "Auvergne-Rhône-Alpes",
    capital: "Lyon",
    center: [4.55, 45.55],
    bbox: { minLon: 2.06, minLat: 44.11, maxLon: 7.18, maxLat: 46.80 },
    polygon: [
      [2.565, 46.425], [3.045, 46.845], [3.685, 46.525], [4.025, 46.185],
      [4.825, 46.185], [5.485, 46.345], [6.025, 46.325], [6.125, 46.205],
      [6.495, 46.405], [6.805, 46.395], [6.845, 46.085], [7.035, 45.925],
      [6.805, 45.645], [7.045, 45.465], [7.095, 45.265], [6.635, 45.115],
      [6.285, 44.985], [5.685, 44.265], [4.725, 44.225], [4.125, 44.425],
      [3.385, 44.785], [2.525, 44.685], [2.085, 45.125], [2.525, 45.685],
      [2.565, 46.425],
    ],
  },
  {
    id: "OCC",
    codeInsee: "76",
    name: "Occitanie",
    capital: "Toulouse",
    center: [2.15, 43.65],
    bbox: { minLon: -0.32, minLat: 42.33, maxLon: 4.85, maxLat: 45.05 },
    polygon: [
      [-0.125, 42.725], [0.085, 43.485], [0.625, 44.045], [1.025, 44.485],
      [1.385, 44.985], [2.085, 45.125], [2.525, 44.685], [3.385, 44.785],
      [4.125, 44.425], [4.725, 44.225], [4.655, 43.345], [4.165, 43.545],
      [3.525, 43.315], [3.045, 43.025], [3.168, 42.435], [2.545, 42.345],
      [1.985, 42.445], [1.445, 42.605], [0.645, 42.695], [-0.125, 42.725],
    ],
  },
  {
    id: "PAC",
    codeInsee: "93",
    name: "Provence-Alpes-Côte d'Azur",
    capital: "Marseille",
    center: [6.05, 43.95],
    bbox: { minLon: 4.23, minLat: 43.07, maxLon: 7.72, maxLat: 45.13 },
    polygon: [
      [4.655, 43.345], [4.725, 44.225], [5.685, 44.265], [6.285, 44.985],
      [6.635, 45.115], [6.765, 44.915], [7.005, 44.785], [6.865, 44.425],
      [7.045, 44.255], [7.635, 44.115], [7.528, 43.782], [7.265, 43.695],
      [6.885, 43.425], [6.425, 43.155], [5.855, 43.085], [5.365, 43.295],
      [4.885, 43.385], [4.655, 43.345],
    ],
  },
  {
    id: "COR",
    codeInsee: "94",
    name: "Corse",
    capital: "Ajaccio",
    center: [9.08, 42.15],
    bbox: { minLon: 8.54, minLat: 41.36, maxLon: 9.56, maxLat: 43.01 },
    polygon: FRANCE_CORSE_POLYGON,
  },
];

/**
 * Détermine l'identifiant de la région administrative française contenant (lat, lon)
 */
export function findRegionForPoint(lat, lon) {
  if (lat >= 41.3 && lat <= 43.1 && lon >= 8.45 && lon <= 9.65) {
    return "COR";
  }
  for (const reg of FRANCE_REGIONS) {
    if (pointInPolygon(lon, lat, reg.polygon)) {
      return reg.id;
    }
  }
  // Repli sur la région dont le centre est le plus proche
  let bestId = "CVL";
  let bestD2 = Infinity;
  for (const reg of FRANCE_REGIONS) {
    const dLon = lon - reg.center[0];
    const dLat = lat - reg.center[1];
    const d2 = dLon * dLon + dLat * dLat;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestId = reg.id;
    }
  }
  return bestId;
}

// ============================================================================
// 3. GRANDS FLEUVES FRANÇAIS & AFFLUENTS STRUCTURANTS
// ============================================================================

export const FRANCE_RIVERS = [
  // 1. La Seine (source Plateau de Langres -> Troyes -> Paris -> Rouen -> Le Havre)
  {
    id: "seine",
    name: "La Seine",
    rank: 1.0,
    lengthKm: 777,
    coordinates: [
      [4.717, 47.486], [4.625, 47.695], [4.532, 47.858], [4.385, 48.035],
      [4.215, 48.165], [4.075, 48.297], [3.905, 48.435], [3.725, 48.515],
      [3.498, 48.485], [3.285, 48.415], [3.085, 48.388], [2.955, 48.385],
      [2.765, 48.445], [2.658, 48.539], [2.545, 48.625], [2.482, 48.725],
      [2.415, 48.815], [2.352, 48.856], [2.255, 48.838], [2.225, 48.895],
      [2.145, 48.945], [2.065, 48.992], [1.965, 48.995], [1.845, 49.005],
      [1.715, 48.992], [1.615, 49.065], [1.482, 49.095], [1.395, 49.195],
      [1.245, 49.285], [1.155, 49.335], [1.095, 49.442], [0.965, 49.425],
      [0.845, 49.485], [0.725, 49.495], [0.565, 49.455], [0.385, 49.435],
      [0.215, 49.438], [0.105, 49.475],
    ],
  },
  // 2. La Loire (Mont Gerbier-de-Jonc -> Saint-Étienne -> Nevers -> Orléans -> Tours -> Nantes -> Saint-Nazaire)
  {
    id: "loire",
    name: "La Loire",
    rank: 1.0,
    lengthKm: 1006,
    coordinates: [
      [4.225, 44.845], [4.035, 44.925], [3.885, 45.045], [4.095, 45.245],
      [4.235, 45.465], [4.185, 45.725], [4.075, 46.038], [3.985, 46.255],
      [3.885, 46.465], [3.655, 46.685], [3.455, 46.835], [3.158, 46.989],
      [3.015, 47.165], [2.885, 47.335], [2.845, 47.525], [2.625, 47.695],
      [2.325, 47.765], [2.085, 47.865], [1.905, 47.898], [1.635, 47.785],
      [1.332, 47.586], [1.125, 47.465], [0.985, 47.412], [0.685, 47.394],
      [0.365, 47.315], [0.082, 47.262], [-0.145, 47.345], [-0.395, 47.415],
      [-0.565, 47.425], [-0.795, 47.375], [-1.025, 47.365], [-1.265, 47.325],
      [-1.554, 47.218], [-1.825, 47.245], [-2.045, 47.275], [-2.185, 47.278],
    ],
  },
  // 3. Le Rhône (Glacier / Léman -> Genève -> Bellegarde -> Lyon -> Valence -> Avignon -> Arles / Camargue)
  {
    id: "rhone",
    name: "Le Rhône",
    rank: 1.0,
    lengthKm: 812,
    coordinates: [
      [6.865, 46.385], [6.625, 46.455], [6.365, 46.365], [6.145, 46.202],
      [5.965, 46.135], [5.825, 46.105], [5.815, 45.925], [5.765, 45.735],
      [5.625, 45.645], [5.435, 45.765], [5.265, 45.815], [5.055, 45.795],
      [4.835, 45.758], [4.815, 45.625], [4.872, 45.525], [4.795, 45.385],
      [4.805, 45.215], [4.835, 45.065], [4.885, 44.933], [4.825, 44.765],
      [4.755, 44.615], [4.745, 44.445], [4.695, 44.285], [4.765, 44.125],
      [4.805, 43.949], [4.685, 43.825], [4.628, 43.676], [4.655, 43.545],
      [4.745, 43.425], [4.835, 43.338],
    ],
  },
  // 4. La Garonne (Val d'Aran -> Montréjeau -> Toulouse -> Agen -> Langon -> Bordeaux -> Estuaire de la Gironde)
  {
    id: "garonne",
    name: "La Garonne",
    rank: 1.0,
    lengthKm: 647,
    coordinates: [
      [0.725, 42.735], [0.685, 42.885], [0.595, 43.055], [0.725, 43.112],
      [0.925, 43.175], [1.085, 43.265], [1.215, 43.385], [1.335, 43.485],
      [1.442, 43.604], [1.345, 43.765], [1.225, 43.895], [1.115, 44.035],
      [0.925, 44.095], [0.765, 44.145], [0.618, 44.202], [0.445, 44.275],
      [0.315, 44.365], [0.185, 44.485], [0.045, 44.545], [-0.145, 44.558],
      [-0.248, 44.555], [-0.365, 44.655], [-0.485, 44.745], [-0.568, 44.838],
      [-0.545, 44.965], [-0.625, 45.045], [-0.715, 45.195], [-0.815, 45.345],
      [-0.945, 45.485], [-1.055, 45.575],
    ],
  },
  // 5. Le Rhin (Lac de Constance -> Bâle -> Mulhouse -> Brisach -> Strasbourg -> Lauterbourg -> Karlsruhe)
  {
    id: "rhin",
    name: "Le Rhin",
    rank: 1.0,
    lengthKm: 325,
    coordinates: [
      [9.175, 47.665], [8.855, 47.695], [8.615, 47.678], [8.385, 47.595],
      [8.125, 47.562], [7.885, 47.558], [7.685, 47.548], [7.588, 47.559],
      [7.558, 47.625], [7.565, 47.685], [7.548, 47.745], [7.552, 47.795],
      [7.558, 47.855], [7.565, 47.915], [7.572, 47.975], [7.578, 48.032],
      [7.592, 48.088], [7.605, 48.145], [7.635, 48.198], [7.665, 48.255],
      [7.695, 48.312], [7.725, 48.365], [7.745, 48.415], [7.765, 48.465],
      [7.782, 48.518], [7.798, 48.573], [7.832, 48.625], [7.865, 48.675],
      [7.912, 48.722], [7.955, 48.765], [8.012, 48.805], [8.065, 48.845],
      [8.112, 48.882], [8.155, 48.915], [8.232, 48.968], [8.315, 49.045],
    ],
  },
  // Affluents structurants français (rank 1.5 à 2.0)
  {
    id: "saone",
    name: "La Saône",
    rank: 1.5,
    lengthKm: 473,
    coordinates: [
      [6.175, 48.095], [5.985, 47.925], [5.865, 47.745], [5.685, 47.565],
      [5.588, 47.445], [5.425, 47.285], [5.265, 47.085], [4.995, 46.895],
      [4.855, 46.782], [4.885, 46.565], [4.835, 46.305], [4.765, 46.085],
      [4.745, 45.925], [4.828, 45.748],
    ],
  },
  {
    id: "marne",
    name: "La Marne",
    rank: 1.5,
    lengthKm: 514,
    coordinates: [
      [5.345, 47.818], [5.195, 48.065], [5.135, 48.285], [4.945, 48.635],
      [4.615, 48.725], [4.365, 48.956], [3.955, 49.045], [3.625, 49.065],
      [3.395, 49.045], [3.085, 48.955], [2.878, 48.958], [2.665, 48.865],
      [2.485, 48.835], [2.412, 48.818],
    ],
  },
  {
    id: "dordogne",
    name: "La Dordogne",
    rank: 1.5,
    lengthKm: 483,
    coordinates: [
      [2.815, 45.535], [2.525, 45.425], [2.245, 45.245], [1.945, 45.065],
      [1.765, 44.895], [1.465, 44.845], [1.215, 44.825], [0.865, 44.835],
      [0.485, 44.852], [0.155, 44.845], [-0.155, 44.895], [-0.245, 44.915],
      [-0.455, 44.965], [-0.585, 45.042],
    ],
  },
  {
    id: "moselle",
    name: "La Moselle",
    rank: 1.5,
    lengthKm: 544,
    coordinates: [
      [6.915, 47.885], [6.625, 48.015], [6.448, 48.175], [6.285, 48.425],
      [6.065, 48.625], [5.895, 48.685], [6.065, 48.895], [6.175, 49.119],
      [6.168, 49.358], [6.368, 49.469],
    ],
  },
  {
    id: "meuse",
    name: "La Meuse",
    rank: 1.5,
    lengthKm: 486,
    coordinates: [
      [5.615, 47.985], [5.665, 48.285], [5.685, 48.545], [5.545, 48.865],
      [5.385, 49.162], [5.185, 49.485], [4.935, 49.702], [4.718, 49.772],
      [4.725, 49.985], [4.835, 50.145],
    ],
  },
  {
    id: "somme",
    name: "La Somme",
    rank: 1.5,
    lengthKm: 245,
    coordinates: [
      [3.365, 49.895], [3.285, 49.845], [2.935, 49.885], [2.625, 49.905],
      [2.298, 49.894], [2.045, 50.015], [1.835, 50.105], [1.615, 50.195],
    ],
  },
  {
    id: "adour",
    name: "L'Adour",
    rank: 1.5,
    lengthKm: 308,
    coordinates: [
      [0.185, 42.945], [0.065, 43.232], [0.015, 43.525], [-0.245, 43.685],
      [-0.595, 43.745], [-0.885, 43.725], [-1.055, 43.710], [-1.235, 43.545],
      [-1.475, 43.493], [-1.535, 43.528],
    ],
  },
  {
    id: "allier",
    name: "L'Allier",
    rank: 1.5,
    lengthKm: 421,
    coordinates: [
      [3.865, 44.585], [3.725, 44.865], [3.425, 45.185], [3.235, 45.545],
      [3.185, 45.785], [3.385, 46.025], [3.425, 46.125], [3.332, 46.565],
      [3.125, 46.845], [3.085, 46.962],
    ],
  },
  {
    id: "lot",
    name: "Le Lot",
    rank: 1.5,
    lengthKm: 485,
    coordinates: [
      [3.685, 44.495], [3.325, 44.485], [2.885, 44.465], [2.525, 44.585],
      [2.205, 44.595], [1.825, 44.485], [1.442, 44.448], [1.025, 44.465],
      [0.705, 44.415], [0.335, 44.315],
    ],
  },
  {
    id: "tarn",
    name: "Le Tarn",
    rank: 1.5,
    lengthKm: 380,
    coordinates: [
      [3.725, 44.365], [3.365, 44.225], [3.078, 44.098], [2.585, 43.965],
      [2.148, 43.928], [1.785, 43.825], [1.455, 43.895], [1.355, 44.018],
      [1.045, 44.085],
    ],
  },
  {
    id: "isere",
    name: "L'Isère",
    rank: 1.5,
    lengthKm: 286,
    coordinates: [
      [7.025, 45.445], [6.685, 45.565], [6.392, 45.675], [6.125, 45.465],
      [5.925, 45.325], [5.724, 45.188], [5.585, 45.255], [5.325, 45.145],
      [5.045, 45.045], [4.865, 44.985],
    ],
  },
  {
    id: "durance",
    name: "La Durance",
    rank: 1.5,
    lengthKm: 323,
    coordinates: [
      [6.685, 44.915], [6.565, 44.715], [6.415, 44.545], [6.045, 44.425],
      [5.945, 44.195], [5.865, 43.925], [5.725, 43.745], [5.425, 43.695],
      [5.085, 43.765], [4.765, 43.918],
    ],
  },
  {
    id: "vilaine",
    name: "La Vilaine",
    rank: 2.0,
    lengthKm: 218,
    coordinates: [
      [-1.065, 48.125], [-1.385, 48.115], [-1.678, 48.112], [-1.785, 47.885],
      [-2.085, 47.652], [-2.285, 47.545], [-2.465, 47.498],
    ],
  },
  {
    id: "charente",
    name: "La Charente",
    rank: 2.0,
    lengthKm: 381,
    coordinates: [
      [0.655, 45.825], [0.345, 46.085], [0.195, 45.885], [0.156, 45.648],
      [-0.325, 45.695], [-0.632, 45.745], [-0.965, 45.935], [-1.125, 45.965],
    ],
  },
  {
    id: "doubs",
    name: "Le Doubs",
    rank: 2.0,
    lengthKm: 453,
    coordinates: [
      [6.195, 46.705], [6.485, 47.025], [6.895, 47.345], [6.798, 47.510],
      [6.365, 47.385], [6.024, 47.238], [5.685, 47.115], [5.492, 47.092],
      [5.125, 46.895],
    ],
  },
  {
    id: "oise",
    name: "L'Oise",
    rank: 2.0,
    lengthKm: 341,
    coordinates: [
      [4.125, 49.945], [3.625, 49.825], [3.385, 49.645], [3.025, 49.565],
      [2.825, 49.418], [2.485, 49.265], [2.215, 49.115], [2.072, 48.992],
    ],
  },
  {
    id: "yonne",
    name: "L'Yonne",
    rank: 2.0,
    lengthKm: 292,
    coordinates: [
      [3.925, 47.025], [3.625, 47.465], [3.572, 47.798], [3.385, 48.015],
      [3.282, 48.198], [3.085, 48.345], [2.955, 48.385],
    ],
  },
  {
    id: "vienne",
    name: "La Vienne",
    rank: 2.0,
    lengthKm: 363,
    coordinates: [
      [2.025, 45.685], [1.585, 45.825], [1.262, 45.833], [0.885, 45.895],
      [0.665, 46.185], [0.585, 46.545], [0.545, 46.815], [0.245, 47.115],
      [0.082, 47.212],
    ],
  },
  {
    id: "cher",
    name: "Le Cher",
    rank: 2.0,
    lengthKm: 365,
    coordinates: [
      [2.485, 45.985], [2.598, 46.342], [2.525, 46.665], [2.165, 47.165],
      [2.065, 47.225], [1.565, 47.315], [1.085, 47.335], [0.545, 47.345],
    ],
  },
];

// ============================================================================
// 4. DÉCODAGE ET GÉNÉRATION DES FICHIERS BINAIRES (.bin) ET JSON
// ============================================================================

/**
 * 4.1 land-mesh.bin & extraction des triangles 3D de la France
 */
function processLandMesh() {
  const srcPath = path.join(MIRROR_DATA_DIR, "land-mesh.bin");
  const rawBuf = fs.readFileSync(srcPath);
  const ab = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength);

  const header = new Uint32Array(ab, 0, 2);
  const u = header[0]; // 104581 sommets
  const d = header[1]; // 440973 indices (146991 triangles)
  const expectedBytes = 8 + u * 16 + d * 4;
  if (ab.byteLength !== expectedBytes) {
    throw new Error(`Taille inattendue pour land-mesh.bin: ${ab.byteLength} != ${expectedBytes}`);
  }

  const positions = new Float32Array(ab, 8, u * 3);
  const scalars = new Float32Array(ab, 8 + u * 12, u);
  const indices = new Uint32Array(ab, 8 + u * 16, d);

  // Réinitialise l'attribut scalaire: 0.0 hors France, 1.0 en France
  scalars.fill(0.0);

  const totalTriangles = d / 3;
  const vertexRemap = new Int32Array(u).fill(-1);
  const francePositions = [];
  const franceLatLon = [];
  const franceIndices = [];
  const franceTriangles = [];

  function getOrAddFranceVertex(origIdx) {
    let mapped = vertexRemap[origIdx];
    if (mapped !== -1) return mapped;
    mapped = franceLatLon.length;
    vertexRemap[origIdx] = mapped;
    const x = positions[origIdx * 3];
    const y = positions[origIdx * 3 + 1];
    const z = positions[origIdx * 3 + 2];
    const { lat, lon } = vec3ToLatLon(x, y, z);
    francePositions.push(round6(x), round6(y), round6(z));
    franceLatLon.push([round4(lat), round4(lon)]);
    return mapped;
  }

  for (let t = 0; t < totalTriangles; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];

    const bx = (positions[i0 * 3] + positions[i1 * 3] + positions[i2 * 3]) / 3;
    const by = (positions[i0 * 3 + 1] + positions[i1 * 3 + 1] + positions[i2 * 3 + 1]) / 3;
    const bz = (positions[i0 * 3 + 2] + positions[i1 * 3 + 2] + positions[i2 * 3 + 2]) / 3;

    const { lat, lon } = vec3ToLatLon(bx, by, bz);
    if (isPointInFrance(lat, lon)) {
      scalars[i0] = 1.0;
      scalars[i1] = 1.0;
      scalars[i2] = 1.0;

      const ni0 = getOrAddFranceVertex(i0);
      const ni1 = getOrAddFranceVertex(i1);
      const ni2 = getOrAddFranceVertex(i2);
      const localTriIndex = franceTriangles.length;
      franceIndices.push(ni0, ni1, ni2);

      const regionId = findRegionForPoint(lat, lon);
      franceTriangles.push({
        index: localTriIndex,
        originalTriangleIndex: t,
        barycenter: {
          lat: round4(lat),
          lon: round4(lon),
          x: round6(bx),
          y: round6(by),
          z: round6(bz),
        },
        regionId,
      });
    }
  }

  // Marque également tout sommet individuel tombant dans le polygone France
  let franceVertexTotal = 0;
  for (let v = 0; v < u; v++) {
    if (scalars[v] === 1.0) {
      franceVertexTotal++;
      continue;
    }
    const { lat, lon } = vec3ToLatLon(
      positions[v * 3],
      positions[v * 3 + 1],
      positions[v * 3 + 2]
    );
    if (isPointInFrance(lat, lon)) {
      scalars[v] = 1.0;
      franceVertexTotal++;
    }
  }

  const outBuf = Buffer.from(ab);
  const outLandMeshPath = path.join(OUT_GLOBE_DIR, "land-mesh.bin");
  const outLandAliasPath = path.join(OUT_GLOBE_DIR, "land.bin");
  fs.writeFileSync(outLandMeshPath, outBuf);
  fs.writeFileSync(outLandAliasPath, outBuf);

  return {
    totalVertices: u,
    totalIndices: d,
    totalTriangles,
    franceVertexTotal,
    byteLength: outBuf.byteLength,
    landMeshFrance: {
      vertexCount: franceLatLon.length,
      triangleCount: franceTriangles.length,
      indexCount: franceIndices.length,
      positions: francePositions,
      latLon: franceLatLon,
      indices: franceIndices,
      triangles: franceTriangles,
    },
  };
}

/**
 * 4.2 lakes-mesh.bin
 */
function processLakesMesh() {
  const srcPath = path.join(MIRROR_DATA_DIR, "lakes-mesh.bin");
  const rawBuf = fs.readFileSync(srcPath);
  const ab = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength);

  const header = new Uint32Array(ab, 0, 2);
  const C = header[0]; // 19365 sommets
  const w = header[1]; // 63654 indices
  const expectedBytes = 8 + C * 12 + w * 4;
  if (ab.byteLength !== expectedBytes) {
    throw new Error(`Taille inattendue pour lakes-mesh.bin: ${ab.byteLength} != ${expectedBytes}`);
  }

  const outBuf = Buffer.from(ab);
  fs.writeFileSync(path.join(OUT_GLOBE_DIR, "lakes-mesh.bin"), outBuf);
  fs.writeFileSync(path.join(OUT_GLOBE_DIR, "lake.bin"), outBuf);

  return {
    vertexCount: C,
    indexCount: w,
    triangleCount: w / 3,
    byteLength: outBuf.byteLength,
  };
}

/**
 * 4.3 country-borders.bin (stride 4 floats par sommet, 8 floats par segment)
 */
function processCountryBorders() {
  const srcPath = path.join(MIRROR_DATA_DIR, "country-borders.bin");
  const rawBuf = fs.readFileSync(srcPath);
  const ab = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength);
  const srcFloats = new Float32Array(ab);
  const srcSegmentCount = srcFloats.length / 8;

  const outFloats = [];

  for (let s = 0; s < srcSegmentCount; s++) {
    const base = s * 8;
    const x0 = srcFloats[base], y0 = srcFloats[base + 1], z0 = srcFloats[base + 2];
    const x1 = srcFloats[base + 4], y1 = srcFloats[base + 5], z1 = srcFloats[base + 6];
    const mx = 0.5 * (x0 + x1);
    const my = 0.5 * (y0 + y1);
    const mz = 0.5 * (z0 + z1);
    const { lat, lon } = vec3ToLatLon(mx, my, mz);
    const nearFrance = lat >= 41.0 && lat <= 51.5 && lon >= -5.5 && lon <= 9.8;
    const w = nearFrance ? 1.0 : 0.25;
    outFloats.push(x0, y0, z0, w, x1, y1, z1, w);
  }

  // Ajout des segments haute précision de la France métropolitaine et de la Corse
  const franceBorderSegments = [
    ...subdividePolylineLonLat(FRANCE_METROPOLE_POLYGON, false, 0.14),
    ...subdividePolylineLonLat(FRANCE_CORSE_POLYGON, false, 0.12),
  ];

  for (const [[lon0, lat0], [lon1, lat1]] of franceBorderSegments) {
    const [x0, y0, z0] = latLonToVec3(lat0, lon0, GLOBE_RADIUS);
    const [x1, y1, z1] = latLonToVec3(lat1, lon1, GLOBE_RADIUS);
    outFloats.push(x0, y0, z0, 1.0, x1, y1, z1, 1.0);
  }

  const finalArray = new Float32Array(outFloats);
  const outBuf = Buffer.from(finalArray.buffer);
  fs.writeFileSync(path.join(OUT_GLOBE_DIR, "country-borders.bin"), outBuf);

  return {
    originalSegments: srcSegmentCount,
    addedFranceSegments: franceBorderSegments.length,
    totalSegments: finalArray.length / 8,
    byteLength: outBuf.byteLength,
  };
}

/**
 * 4.4 rivers-lines.bin (stride 4 floats par sommet: [x, y, z, rank])
 */
function processRiversLines() {
  const srcPath = path.join(MIRROR_DATA_DIR, "rivers-lines.bin");
  const rawBuf = fs.readFileSync(srcPath);
  const ab = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength);
  const srcFloats = new Float32Array(ab);
  const srcSegmentCount = srcFloats.length / 8;

  const outFloats = [];
  let keptWorldSegments = 0;
  let keptFranceOriginalSegments = 0;

  for (let s = 0; s < srcSegmentCount; s++) {
    const base = s * 8;
    const x0 = srcFloats[base], y0 = srcFloats[base + 1], z0 = srcFloats[base + 2], r0 = srcFloats[base + 3];
    const x1 = srcFloats[base + 4], y1 = srcFloats[base + 5], z1 = srcFloats[base + 6], r1 = srcFloats[base + 7];

    const mx = 0.5 * (x0 + x1);
    const my = 0.5 * (y0 + y1);
    const mz = 0.5 * (z0 + z1);
    const { lat, lon } = vec3ToLatLon(mx, my, mz);
    const avgRank = 0.5 * (r0 + r1);

    if (isPointInFrance(lat, lon)) {
      // Fleuve en France : promu au rang maximal 1.0
      outFloats.push(x0, y0, z0, 1.0, x1, y1, z1, 1.0);
      keptFranceOriginalSegments++;
    } else if (lat >= 35.0 && lat <= 70.0 && lon >= -12.0 && lon <= 30.0) {
      // Europe hors France : conservé mais légèrement adouci (+1.5)
      const nr0 = Math.min(6.0, r0 + 1.5);
      const nr1 = Math.min(6.0, r1 + 1.5);
      outFloats.push(x0, y0, z0, nr0, x1, y1, z1, nr1);
      keptWorldSegments++;
    } else if (avgRank <= 2.0) {
      // Hors Europe : seuls les très grands fleuves sont gardés, relégués à rank = 5.5
      outFloats.push(x0, y0, z0, 5.5, x1, y1, z1, 5.5);
      keptWorldSegments++;
    }
  }

  // Injection des fleuves français haute définition (Seine, Loire, Rhône, Garonne, Rhin + affluents)
  let injectedFranceRiverSegments = 0;
  for (const river of FRANCE_RIVERS) {
    const segs = subdividePolylineLonLat(river.coordinates, false, 0.08);
    for (const [[lon0, lat0], [lon1, lat1]] of segs) {
      const [x0, y0, z0] = latLonToVec3(lat0, lon0, GLOBE_RADIUS);
      const [x1, y1, z1] = latLonToVec3(lat1, lon1, GLOBE_RADIUS);
      outFloats.push(x0, y0, z0, river.rank, x1, y1, z1, river.rank);
      injectedFranceRiverSegments++;
    }
  }

  const finalArray = new Float32Array(outFloats);
  const outBuf = Buffer.from(finalArray.buffer);
  fs.writeFileSync(path.join(OUT_GLOBE_DIR, "rivers-lines.bin"), outBuf);
  fs.writeFileSync(path.join(OUT_GLOBE_DIR, "river.bin"), outBuf);

  return {
    originalSegments: srcSegmentCount,
    keptWorldSegments,
    keptFranceOriginalSegments,
    injectedFranceRiverSegments,
    totalSegments: finalArray.length / 8,
    byteLength: outBuf.byteLength,
  };
}

/**
 * 4.5 admin1-borders.bin (stride 3 floats par sommet: [x, y, z])
 */
function processAdmin1Borders() {
  const srcPath = path.join(MIRROR_DATA_DIR, "admin1-borders.bin");
  const rawBuf = fs.readFileSync(srcPath);
  const ab = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength);
  const srcFloats = new Float32Array(ab);
  const srcSegmentCount = srcFloats.length / 6;

  const outFloats = [];
  let keptBackgroundSegments = 0;

  for (let s = 0; s < srcSegmentCount; s++) {
    const base = s * 6;
    const x0 = srcFloats[base], y0 = srcFloats[base + 1], z0 = srcFloats[base + 2];
    const x1 = srcFloats[base + 3], y1 = srcFloats[base + 4], z1 = srcFloats[base + 5];
    const mx = 0.5 * (x0 + x1);
    const my = 0.5 * (y0 + y1);
    const mz = 0.5 * (z0 + z1);
    const { lat, lon } = vec3ToLatLon(mx, my, mz);

    // On conserve les segments en France et dans les pays limitrophes proches
    if (lat >= 38.0 && lat <= 55.0 && lon >= -8.0 && lon <= 16.0) {
      outFloats.push(x0, y0, z0, x1, y1, z1);
      keptBackgroundSegments++;
    }
  }

  // Génération haute définition des frontières des 13 régions françaises
  const regionsWith3D = [];
  let addedRegionSegments = 0;

  for (const reg of FRANCE_REGIONS) {
    const segs = subdividePolylineLonLat(reg.polygon, false, 0.11);
    const segs3D = [];
    for (const [[lon0, lat0], [lon1, lat1]] of segs) {
      const [x0, y0, z0] = latLonToVec3(lat0, lon0, GLOBE_RADIUS);
      const [x1, y1, z1] = latLonToVec3(lat1, lon1, GLOBE_RADIUS);
      outFloats.push(x0, y0, z0, x1, y1, z1);
      segs3D.push([
        round6(x0), round6(y0), round6(z0),
        round6(x1), round6(y1), round6(z1),
      ]);
      addedRegionSegments++;
    }
    regionsWith3D.push({
      ...reg,
      borderSegments3D: segs3D,
    });
  }

  const finalArray = new Float32Array(outFloats);
  const outBuf = Buffer.from(finalArray.buffer);
  fs.writeFileSync(path.join(OUT_GLOBE_DIR, "admin1-borders.bin"), outBuf);

  return {
    originalSegments: srcSegmentCount,
    keptBackgroundSegments,
    addedRegionSegments,
    totalSegments: finalArray.length / 6,
    byteLength: outBuf.byteLength,
    regionsWith3D,
  };
}

/**
 * 4.6 population.bin (stride 4 floats [x, y, z, weight] pour les grands pôles urbains et ferroviaires)
 */
function buildPopulationBin() {
  const hubs = [
    // Grands pôles français
    { name: "Paris", lat: 48.8566, lon: 2.3522, weight: 1.0 },
    { name: "Lyon", lat: 45.7640, lon: 4.8357, weight: 0.92 },
    { name: "Marseille", lat: 43.2965, lon: 5.3698, weight: 0.90 },
    { name: "Lille", lat: 50.6292, lon: 3.0573, weight: 0.86 },
    { name: "Bordeaux", lat: 44.8378, lon: -0.5792, weight: 0.86 },
    { name: "Toulouse", lat: 43.6047, lon: 1.4442, weight: 0.85 },
    { name: "Nantes", lat: 47.2184, lon: -1.5536, weight: 0.82 },
    { name: "Strasbourg", lat: 48.5734, lon: 7.7521, weight: 0.82 },
    { name: "Nice", lat: 43.7102, lon: 7.2620, weight: 0.80 },
    { name: "Rennes", lat: 48.1173, lon: -1.6778, weight: 0.78 },
    { name: "Montpellier", lat: 43.6108, lon: 3.8767, weight: 0.78 },
    { name: "Grenoble", lat: 45.1885, lon: 5.7245, weight: 0.74 },
    { name: "Toulon", lat: 43.1242, lon: 5.9280, weight: 0.72 },
    { name: "Dijon", lat: 47.3220, lon: 5.0415, weight: 0.72 },
    { name: "Angers", lat: 47.4784, lon: -0.5632, weight: 0.70 },
    { name: "Le Mans", lat: 48.0061, lon: 0.1996, weight: 0.68 },
    { name: "Reims", lat: 49.2583, lon: 4.0317, weight: 0.70 },
    { name: "Tours", lat: 47.3941, lon: 0.6848, weight: 0.72 },
    { name: "Clermont-Ferrand", lat: 45.7772, lon: 3.0870, weight: 0.70 },
    { name: "Orléans", lat: 47.9029, lon: 1.9093, weight: 0.68 },
    { name: "Rouen", lat: 49.4432, lon: 1.0999, weight: 0.74 },
    { name: "Le Havre", lat: 49.4944, lon: 0.1079, weight: 0.68 },
    { name: "Metz", lat: 49.1193, lon: 6.1757, weight: 0.70 },
    { name: "Nancy", lat: 48.6921, lon: 6.1844, weight: 0.70 },
    { name: "Mulhouse", lat: 47.7508, lon: 7.3359, weight: 0.68 },
    { name: "Brest", lat: 48.3904, lon: -4.4861, weight: 0.66 },
    { name: "Quimper", lat: 47.9960, lon: -4.1024, weight: 0.62 },
    { name: "Poitiers", lat: 46.5802, lon: 0.3404, weight: 0.66 },
    { name: "La Rochelle", lat: 46.1603, lon: -1.1511, weight: 0.65 },
    { name: "Limoges", lat: 45.8336, lon: 1.2611, weight: 0.64 },
    { name: "Pau", lat: 43.2951, lon: -0.3708, weight: 0.63 },
    { name: "Bayonne", lat: 43.4929, lon: -1.4748, weight: 0.64 },
    { name: "Perpignan", lat: 42.6887, lon: 2.8948, weight: 0.65 },
    { name: "Nîmes", lat: 43.8367, lon: 4.3601, weight: 0.68 },
    { name: "Avignon", lat: 43.9493, lon: 4.8055, weight: 0.70 },
    { name: "Valence", lat: 44.9334, lon: 4.8924, weight: 0.66 },
    { name: "Annecy", lat: 45.8992, lon: 6.1294, weight: 0.66 },
    { name: "Chambéry", lat: 45.5646, lon: 5.9178, weight: 0.64 },
    { name: "Besançon", lat: 47.2378, lon: 6.0241, weight: 0.65 },
    { name: "Amiens", lat: 49.8941, lon: 2.2958, weight: 0.66 },
    { name: "Caen", lat: 49.1829, lon: -0.3707, weight: 0.66 },
    { name: "Ajaccio", lat: 41.9192, lon: 8.7386, weight: 0.60 },
    { name: "Bastia", lat: 42.6973, lon: 9.4509, weight: 0.60 },
    // Pôles européens interconnectés (Eurostar, TGV Lyria, Thalys, DB, Renfe, Trenitalia)
    { name: "London", lat: 51.5074, lon: -0.1278, weight: 0.90 },
    { name: "Bruxelles", lat: 50.8503, lon: 4.3517, weight: 0.85 },
    { name: "Amsterdam", lat: 52.3676, lon: 4.9041, weight: 0.82 },
    { name: "Frankfurt", lat: 50.1109, lon: 8.6821, weight: 0.84 },
    { name: "Genève", lat: 46.2044, lon: 6.1432, weight: 0.78 },
    { name: "Zürich", lat: 47.3769, lon: 8.5417, weight: 0.80 },
    { name: "Milano", lat: 45.4642, lon: 9.1900, weight: 0.84 },
    { name: "Torino", lat: 45.0703, lon: 7.6869, weight: 0.76 },
    { name: "Barcelona", lat: 41.3874, lon: 2.1686, weight: 0.84 },
    { name: "Luxembourg", lat: 49.6116, lon: 6.1319, weight: 0.72 },
  ];

  const floats = new Float32Array(hubs.length * 4);
  for (let i = 0; i < hubs.length; i++) {
    const h = hubs[i];
    const [x, y, z] = latLonToVec3(h.lat, h.lon, GLOBE_RADIUS);
    floats[i * 4] = x;
    floats[i * 4 + 1] = y;
    floats[i * 4 + 2] = z;
    floats[i * 4 + 3] = h.weight;
  }

  const outBuf = Buffer.from(floats.buffer);
  fs.writeFileSync(path.join(OUT_GLOBE_DIR, "population.bin"), outBuf);
  return { hubCount: hubs.length, byteLength: outBuf.byteLength };
}

/**
 * Exécution complète du build
 */
export function buildGlobeFrance() {
  fs.mkdirSync(OUT_GLOBE_DIR, { recursive: true });

  const landStats = processLandMesh();
  const lakesStats = processLakesMesh();
  const bordersStats = processCountryBorders();
  const riversStats = processRiversLines();
  const admin1Stats = processAdmin1Borders();
  const popStats = buildPopulationBin();

  const franceContoursPayload = {
    version: "2.0.0",
    generatedAt: new Date().toISOString(),
    theme: {
      worldOffColor: "#0D0F14",
      franceFillLow: "#3B4354",
      franceFillHigh: "#4C566A",
      franceBorderColor: "#7C89A3",
      franceRegionBorderColor: "#5E6B85",
      franceRiverColor: "#38BDF8",
    },
    bbox: {
      metropole: { minLat: 41.3, maxLat: 51.1, minLon: -5.2, maxLon: 8.3 },
      corse: { minLat: 41.3, maxLat: 43.1, minLon: 8.5, maxLon: 9.6 },
      france: { minLat: 41.3, maxLat: 51.1, minLon: -5.2, maxLon: 9.6 },
    },
    polygons: {
      metropole: FRANCE_METROPOLE_POLYGON,
      corse: FRANCE_CORSE_POLYGON,
    },
    regions: admin1Stats.regionsWith3D,
    rivers: FRANCE_RIVERS,
    landMeshFrance: landStats.landMeshFrance,
  };

  const outJsonPath = path.join(OUT_GLOBE_DIR, "france-contours.json");
  fs.writeFileSync(outJsonPath, JSON.stringify(franceContoursPayload, null, 2), "utf8");
  const jsonStat = fs.statSync(outJsonPath);

  console.log("=== BUILD GLOBE FRANCE TERMINÉ ===");
  console.log(`- land-mesh.bin / land.bin     : ${landStats.byteLength} octets (${landStats.totalVertices} sommets, ${landStats.totalTriangles} triangles, dont ${landStats.landMeshFrance.triangleCount} triangles en France et ${landStats.landMeshFrance.vertexCount} sommets réindexés)`);
  console.log(`- lakes-mesh.bin / lake.bin    : ${lakesStats.byteLength} octets (${lakesStats.vertexCount} sommets, ${lakesStats.triangleCount} triangles)`);
  console.log(`- country-borders.bin          : ${bordersStats.byteLength} octets (${bordersStats.totalSegments} segments, dont +${bordersStats.addedFranceSegments} segments HD France)`);
  console.log(`- rivers-lines.bin / river.bin : ${riversStats.byteLength} octets (${riversStats.totalSegments} segments, dont ${riversStats.injectedFranceRiverSegments} segments HD fleuves français)`);
  console.log(`- admin1-borders.bin           : ${admin1Stats.byteLength} octets (${admin1Stats.totalSegments} segments, dont ${admin1Stats.addedRegionSegments} segments HD des 13 régions)`);
  console.log(`- population.bin               : ${popStats.byteLength} octets (${popStats.hubCount} pôles)`);
  console.log(`- france-contours.json         : ${jsonStat.size} octets (${FRANCE_REGIONS.length} régions, ${FRANCE_RIVERS.length} fleuves, ${landStats.landMeshFrance.triangleCount} triangles 3D France)`);

  return {
    landStats,
    lakesStats,
    bordersStats,
    riversStats,
    admin1Stats,
    popStats,
    franceContoursBytes: jsonStat.size,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  buildGlobeFrance();
}


