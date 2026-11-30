/**
 * Global Rail Backbone — Surcouche Géographique & Contrôle Caméra France
 * Fichier : /src/globe-france-overlay.js
 *
 * Responsabilités :
 *  1. Chargement asynchrone de `/data/globe/france-contours.json` avec fallback
 *     géométrique complet intégré dès la frame 0 (Métropole, Corse, 13 régions,
 *     5 grands fleuves) compatible navigateur et Node.js.
 *  2. Préréglages caméra (`FRANCE_CAMERA_PRESET`, `WORLD_CAMERA_PRESET`,
 *     `EUROPE_CAMERA_PRESET`) et navigation fluide (`focusFranceMap`,
 *     `focusWorldSphere`, `focusEuropeMap`, `focusLocation`).
 *  3. Tests d'appartenance géographique 2D (`isPointInFrance`) et 3D sur la
 *     sphère unité GOB (`is3DVertexInFrance`), alignés sur `src/app-trains-patch.js`.
 *  4. Projection 3D -> 2D écran (`projectGeoPoint`) et rendu Canvas 2D haute
 *     précision (`renderFranceOverlay2D`) : régions, fleuves, liseré lumineux
 *     Hexagone + Corse, libellés régionaux et badge callout en vue Sphère Monde.
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const GLOBE_RADIUS = 1.0;

export const FRANCE_CAMERA_PRESET = Object.freeze({
  lat: 46.6,
  lon: 2.35,
  lng: 2.35,
  dist: 1.22,
  altitude: 0.22,
});

export const WORLD_CAMERA_PRESET = Object.freeze({
  lat: 45.0,
  lon: 2.5,
  lng: 2.5,
  dist: 2.42,
  altitude: 1.42,
});

export const EUROPE_CAMERA_PRESET = Object.freeze({
  lat: 47.5,
  lon: 4.5,
  lng: 4.5,
  dist: 1.62,
  altitude: 0.62,
});

/**
 * Contours géométriques complets intégrés pour le rendu immédiat (frame 0)
 * et l'exécution hors-ligne / Node.js sans serveur HTTP actif.
 */
export const FALLBACK_FRANCE_CONTOURS = Object.freeze({
  version: "2.0.0-fallback",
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
    metropole: [
      [2.545, 51.089],
      [1.856, 50.965],
      [1.556, 50.365],
      [1.078, 49.932],
      [0.168, 49.655],
      [0.052, 49.362],
      [-1.265, 49.685],
      [-1.855, 49.485],
      [-1.565, 48.665],
      [-2.025, 48.652],
      [-3.015, 48.805],
      [-3.825, 48.725],
      [-4.775, 48.515],
      [-4.325, 48.315],
      [-4.525, 47.925],
      [-3.915, 47.825],
      [-3.125, 47.485],
      [-2.525, 47.425],
      [-2.065, 46.965],
      [-1.795, 46.495],
      [-1.165, 46.155],
      [-1.065, 45.625],
      [-1.245, 44.785],
      [-1.315, 44.185],
      [-1.555, 43.485],
      [-1.325, 43.085],
      [0.165, 42.695],
      [1.445, 42.605],
      [2.335, 42.365],
      [3.045, 42.725],
      [3.525, 43.315],
      [4.425, 43.455],
      [5.125, 43.335],
      [6.155, 43.085],
      [6.885, 43.425],
      [7.528, 43.782],
      [7.385, 44.185],
      [7.005, 44.785],
      [6.885, 45.185],
      [6.805, 45.645],
      [7.035, 45.925],
      [6.495, 46.405],
      [5.955, 46.135],
      [6.455, 46.795],
      [7.045, 47.345],
      [7.565, 47.795],
      [7.845, 48.585],
      [7.935, 49.045],
      [7.045, 49.185],
      [6.125, 49.495],
      [5.235, 49.635],
      [4.765, 50.155],
      [4.165, 50.325],
      [3.125, 50.785],
      [2.545, 51.089],
    ],
    corse: [
      [9.412, 43.008],
      [9.468, 42.845],
      [9.455, 42.685],
      [9.535, 42.425],
      [9.555, 42.155],
      [9.405, 41.985],
      [9.395, 41.755],
      [9.365, 41.585],
      [9.265, 41.445],
      [9.162, 41.368],
      [9.015, 41.435],
      [8.865, 41.555],
      [8.755, 41.695],
      [8.645, 41.845],
      [8.595, 41.935],
      [8.655, 42.065],
      [8.545, 42.245],
      [8.555, 42.385],
      [8.695, 42.545],
      [8.765, 42.585],
      [8.945, 42.655],
      [9.145, 42.695],
      [9.295, 42.735],
      [9.335, 42.885],
      [9.412, 43.008],
    ],
  },
  regions: [
    {
      id: "HDF",
      codeInsee: "32",
      name: "Hauts-de-France",
      capital: "Lille",
      center: [2.78, 49.98],
      bbox: { minLon: 1.38, minLat: 48.84, maxLon: 4.25, maxLat: 51.09 },
      polygon: [
        [2.545, 51.089],
        [2.105, 51.014],
        [1.658, 50.873],
        [1.584, 50.725],
        [1.556, 50.365],
        [1.468, 50.095],
        [1.385, 50.065],
        [1.685, 49.785],
        [1.765, 49.425],
        [1.785, 49.215],
        [2.125, 49.185],
        [2.565, 49.085],
        [3.085, 49.045],
        [3.385, 48.855],
        [3.585, 48.945],
        [3.865, 49.265],
        [4.225, 49.625],
        [4.245, 49.965],
        [4.165, 50.325],
        [3.565, 50.505],
        [3.125, 50.785],
        [2.645, 50.855],
        [2.545, 51.089],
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
        [1.385, 50.065],
        [0.708, 49.865],
        [0.095, 49.492],
        [-0.365, 49.298],
        [-1.185, 49.452],
        [-1.265, 49.685],
        [-1.938, 49.718],
        [-1.712, 49.285],
        [-1.565, 48.665],
        [-1.515, 48.635],
        [-1.385, 48.465],
        [-0.885, 48.425],
        [-0.125, 48.385],
        [0.585, 48.225],
        [0.925, 48.545],
        [1.465, 48.785],
        [1.645, 49.045],
        [1.785, 49.215],
        [1.765, 49.425],
        [1.685, 49.785],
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
        [1.785, 49.215],
        [2.125, 49.185],
        [2.565, 49.085],
        [3.085, 49.045],
        [3.385, 48.855],
        [3.525, 48.625],
        [3.265, 48.365],
        [2.945, 48.185],
        [2.485, 48.155],
        [2.045, 48.295],
        [1.585, 48.585],
        [1.465, 48.785],
        [1.645, 49.045],
        [1.785, 49.215],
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
        [4.245, 49.965],
        [4.765, 50.155],
        [4.965, 49.765],
        [5.485, 49.625],
        [6.125, 49.495],
        [6.635, 49.365],
        [7.045, 49.185],
        [7.625, 49.115],
        [8.232, 48.968],
        [7.845, 48.585],
        [7.585, 48.035],
        [7.588, 47.589],
        [7.185, 47.445],
        [6.825, 47.685],
        [6.245, 47.925],
        [5.785, 47.685],
        [5.245, 47.585],
        [4.565, 47.925],
        [3.865, 48.185],
        [3.525, 48.625],
        [3.385, 48.855],
        [3.585, 48.945],
        [3.865, 49.265],
        [4.225, 49.625],
        [4.245, 49.965],
      ],
    },
    {
      id: "BRE",
      codeInsee: "53",
      name: "Bretagne",
      capital: "Rennes",
      center: [-2.85, 48.18],
      bbox: { minLon: -4.8, minLat: 47.28, maxLon: -1.02, maxLat: 48.87 },
      polygon: [
        [-1.515, 48.635],
        [-2.025, 48.652],
        [-2.562, 48.555],
        [-3.015, 48.805],
        [-3.585, 48.782],
        [-4.455, 48.625],
        [-4.795, 48.405],
        [-4.325, 48.315],
        [-4.735, 48.038],
        [-4.365, 47.795],
        [-3.625, 47.765],
        [-3.125, 47.485],
        [-2.525, 47.425],
        [-2.445, 47.295],
        [-2.025, 47.565],
        [-1.325, 47.695],
        [-1.085, 48.065],
        [-1.385, 48.465],
        [-1.515, 48.635],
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
        [-1.385, 48.465],
        [-0.885, 48.425],
        [-0.125, 48.385],
        [0.585, 48.225],
        [0.865, 47.925],
        [0.685, 47.625],
        [0.165, 47.185],
        [-0.465, 46.985],
        [-0.785, 46.425],
        [-1.225, 46.295],
        [-1.795, 46.495],
        [-2.155, 46.795],
        [-2.165, 47.275],
        [-2.445, 47.295],
        [-2.025, 47.565],
        [-1.325, 47.695],
        [-1.085, 48.065],
        [-1.385, 48.465],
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
        [0.585, 48.225],
        [0.925, 48.545],
        [1.465, 48.785],
        [1.585, 48.585],
        [2.045, 48.295],
        [2.485, 48.155],
        [2.945, 48.185],
        [3.025, 47.685],
        [3.045, 46.845],
        [2.565, 46.425],
        [1.685, 46.385],
        [1.025, 46.585],
        [0.585, 46.965],
        [0.165, 47.185],
        [0.685, 47.625],
        [0.865, 47.925],
        [0.585, 48.225],
      ],
    },
    {
      id: "BFC",
      codeInsee: "27",
      name: "Bourgogne-Franche-Comté",
      capital: "Dijon",
      center: [4.85, 47.25],
      bbox: { minLon: 2.85, minLat: 46.15, maxLon: 7.19, maxLat: 48.4 },
      polygon: [
        [2.945, 48.185],
        [3.265, 48.365],
        [3.525, 48.625],
        [3.865, 48.185],
        [4.565, 47.925],
        [5.245, 47.585],
        [5.785, 47.685],
        [6.245, 47.925],
        [6.825, 47.685],
        [7.185, 47.445],
        [6.895, 47.185],
        [6.455, 46.795],
        [6.025, 46.325],
        [5.485, 46.345],
        [4.825, 46.185],
        [4.025, 46.185],
        [3.685, 46.525],
        [3.045, 46.845],
        [3.025, 47.685],
        [2.945, 48.185],
      ],
    },
    {
      id: "NAQ",
      codeInsee: "75",
      name: "Nouvelle-Aquitaine",
      capital: "Bordeaux",
      center: [0.35, 45.2],
      bbox: { minLon: -1.79, minLat: 42.78, maxLon: 2.61, maxLat: 47.18 },
      polygon: [
        [-1.225, 46.295],
        [-0.785, 46.425],
        [-0.465, 46.985],
        [0.165, 47.185],
        [0.585, 46.965],
        [1.025, 46.585],
        [1.685, 46.385],
        [2.565, 46.425],
        [2.525, 45.685],
        [2.085, 45.125],
        [1.385, 44.985],
        [1.025, 44.485],
        [0.625, 44.045],
        [0.085, 43.485],
        [-0.125, 42.725],
        [-0.545, 42.795],
        [-1.325, 43.085],
        [-1.785, 43.372],
        [-1.465, 43.595],
        [-1.315, 44.185],
        [-1.185, 44.655],
        [-1.215, 45.185],
        [-1.155, 45.555],
        [-1.145, 45.985],
        [-1.225, 46.295],
      ],
    },
    {
      id: "ARA",
      codeInsee: "84",
      name: "Auvergne-Rhône-Alpes",
      capital: "Lyon",
      center: [4.55, 45.55],
      bbox: { minLon: 2.06, minLat: 44.11, maxLon: 7.18, maxLat: 46.8 },
      polygon: [
        [2.565, 46.425],
        [3.045, 46.845],
        [3.685, 46.525],
        [4.025, 46.185],
        [4.825, 46.185],
        [5.485, 46.345],
        [6.025, 46.325],
        [6.125, 46.205],
        [6.495, 46.405],
        [6.805, 46.395],
        [6.845, 46.085],
        [7.035, 45.925],
        [6.805, 45.645],
        [7.045, 45.465],
        [7.095, 45.265],
        [6.635, 45.115],
        [6.285, 44.985],
        [5.685, 44.265],
        [4.725, 44.225],
        [4.125, 44.425],
        [3.385, 44.785],
        [2.525, 44.685],
        [2.085, 45.125],
        [2.525, 45.685],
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
        [-0.125, 42.725],
        [0.085, 43.485],
        [0.625, 44.045],
        [1.025, 44.485],
        [1.385, 44.985],
        [2.085, 45.125],
        [2.525, 44.685],
        [3.385, 44.785],
        [4.125, 44.425],
        [4.725, 44.225],
        [4.655, 43.345],
        [4.165, 43.545],
        [3.525, 43.315],
        [3.045, 43.025],
        [3.168, 42.435],
        [2.545, 42.345],
        [1.985, 42.445],
        [1.445, 42.605],
        [0.645, 42.695],
        [-0.125, 42.725],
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
        [4.655, 43.345],
        [4.725, 44.225],
        [5.685, 44.265],
        [6.285, 44.985],
        [6.635, 45.115],
        [6.765, 44.915],
        [7.005, 44.785],
        [6.865, 44.425],
        [7.045, 44.255],
        [7.635, 44.115],
        [7.528, 43.782],
        [7.265, 43.695],
        [6.885, 43.425],
        [6.425, 43.155],
        [5.855, 43.085],
        [5.365, 43.295],
        [4.885, 43.385],
        [4.655, 43.345],
      ],
    },
    {
      id: "COR",
      codeInsee: "94",
      name: "Corse",
      capital: "Ajaccio",
      center: [9.08, 42.15],
      bbox: { minLon: 8.54, minLat: 41.36, maxLon: 9.56, maxLat: 43.01 },
      polygon: [
        [9.412, 43.008],
        [9.468, 42.845],
        [9.455, 42.685],
        [9.535, 42.425],
        [9.555, 42.155],
        [9.405, 41.985],
        [9.395, 41.755],
        [9.365, 41.585],
        [9.265, 41.445],
        [9.162, 41.368],
        [9.015, 41.435],
        [8.865, 41.555],
        [8.755, 41.695],
        [8.645, 41.845],
        [8.595, 41.935],
        [8.655, 42.065],
        [8.545, 42.245],
        [8.555, 42.385],
        [8.695, 42.545],
        [8.765, 42.585],
        [8.945, 42.655],
        [9.145, 42.695],
        [9.295, 42.735],
        [9.335, 42.885],
        [9.412, 43.008],
      ],
    },
  ],
  rivers: [
    {
      id: "seine",
      name: "La Seine",
      rank: 1,
      lengthKm: 777,
      coordinates: [
        [4.717, 47.486],
        [4.532, 47.858],
        [4.215, 48.165],
        [3.905, 48.435],
        [3.498, 48.485],
        [3.085, 48.388],
        [2.765, 48.445],
        [2.545, 48.625],
        [2.415, 48.815],
        [2.352, 48.856],
        [2.225, 48.895],
        [2.065, 48.992],
        [1.715, 48.992],
        [1.482, 49.095],
        [1.245, 49.285],
        [1.095, 49.442],
        [0.845, 49.485],
        [0.565, 49.455],
        [0.215, 49.438],
        [0.105, 49.475],
      ],
    },
    {
      id: "loire",
      name: "La Loire",
      rank: 1,
      lengthKm: 1006,
      coordinates: [
        [4.225, 44.845],
        [3.885, 45.045],
        [4.235, 45.465],
        [4.075, 46.038],
        [3.885, 46.465],
        [3.455, 46.835],
        [3.015, 47.165],
        [2.845, 47.525],
        [2.325, 47.765],
        [1.905, 47.898],
        [1.332, 47.586],
        [0.985, 47.412],
        [0.685, 47.394],
        [0.082, 47.262],
        [-0.395, 47.415],
        [-0.795, 47.375],
        [-1.265, 47.325],
        [-1.554, 47.218],
        [-2.045, 47.275],
        [-2.185, 47.278],
      ],
    },
    {
      id: "rhone",
      name: "Le Rhône",
      rank: 1,
      lengthKm: 812,
      coordinates: [
        [6.865, 46.385],
        [6.365, 46.365],
        [5.965, 46.135],
        [5.815, 45.925],
        [5.625, 45.645],
        [5.265, 45.815],
        [4.835, 45.758],
        [4.872, 45.525],
        [4.805, 45.215],
        [4.885, 44.933],
        [4.755, 44.615],
        [4.695, 44.285],
        [4.805, 43.949],
        [4.628, 43.676],
        [4.745, 43.425],
        [4.835, 43.338],
      ],
    },
    {
      id: "garonne",
      name: "La Garonne",
      rank: 1,
      lengthKm: 647,
      coordinates: [
        [0.725, 42.735],
        [0.595, 43.055],
        [0.925, 43.175],
        [1.215, 43.385],
        [1.442, 43.604],
        [1.225, 43.895],
        [0.925, 44.095],
        [0.618, 44.202],
        [0.315, 44.365],
        [0.045, 44.545],
        [-0.248, 44.555],
        [-0.485, 44.745],
        [-0.568, 44.838],
        [-0.625, 45.045],
        [-0.815, 45.345],
        [-1.055, 45.575],
      ],
    },
    {
      id: "rhin",
      name: "Le Rhin",
      rank: 1,
      lengthKm: 325,
      coordinates: [
        [9.175, 47.665],
        [8.615, 47.678],
        [8.125, 47.562],
        [7.588, 47.559],
        [7.548, 47.745],
        [7.565, 47.915],
        [7.592, 48.088],
        [7.665, 48.255],
        [7.745, 48.415],
        [7.798, 48.573],
        [7.912, 48.722],
        [8.065, 48.845],
        [8.232, 48.968],
        [8.315, 49.045],
      ],
    },
  ],
});

let activeFranceContours = FALLBACK_FRANCE_CONTOURS;
let pendingContoursLoadPromise = null;

function clamp(val, min, max) {
  return val < min ? min : val > max ? max : val;
}

function getWindowObj() {
  return typeof window !== "undefined" ? window : null;
}

/**
 * Retourne les contours actifs de la France (JSON chargé ou fallback intégré).
 */
export function getFranceContours() {
  return activeFranceContours || FALLBACK_FRANCE_CONTOURS;
}

/**
 * Charge `/data/globe/france-contours.json` dans le navigateur et met à jour
 * `activeFranceContours`. Retourne toujours un objet de contours valide sans
 * jamais lever d'exception non gérée (compatible Node.js et hors-ligne).
 */
export async function loadFranceContours(url = "/data/globe/france-contours.json") {
  const win = getWindowObj();
  if (!win || typeof fetch !== "function") {
    return activeFranceContours;
  }

  if (pendingContoursLoadPromise) {
    return pendingContoursLoadPromise;
  }

  pendingContoursLoadPromise = (async () => {
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (!response || !response.ok) {
        return activeFranceContours;
      }
      const data = await response.json();
      if (
        data &&
        typeof data === "object" &&
        data.polygons &&
        Array.isArray(data.polygons.metropole) &&
        data.polygons.metropole.length >= 10
      ) {
        activeFranceContours = data;
        if (win) {
          win.__GOB_FRANCE_CONTOURS__ = data;
        }
      }
    } catch (_err) {
      // Garde silencieusement FALLBACK_FRANCE_CONTOURS en cas d'erreur réseau ou Node
    } finally {
      pendingContoursLoadPromise = null;
    }
    return activeFranceContours;
  })();

  return pendingContoursLoadPromise;
}

/**
 * Convertit `(lat, lon, radius)` en coordonnées 3D `(x, y, z)` sur la sphère unité GOB.
 */
export function latLonToXYZ(lat, lon, radius = GLOBE_RADIUS) {
  const win = getWindowObj();
  if (win && win.__GOB_MATH__ && typeof win.__GOB_MATH__.latLonToXYZ === "function") {
    return win.__GOB_MATH__.latLonToXYZ(lat, lon, radius);
  }
  const r = Number.isFinite(Number(radius)) ? Number(radius) : GLOBE_RADIUS;
  const la = Number(lat) || 0;
  const lo = Number(lon) || 0;
  const theta = (lo + 180.0) * DEG2RAD;
  const phi = (90.0 - la) * DEG2RAD;
  const sinPhi = Math.sin(phi);
  return {
    x: -r * sinPhi * Math.cos(theta),
    y: r * Math.cos(phi),
    z: r * sinPhi * Math.sin(theta),
  };
}

/**
 * Convertit un sommet 3D `(x, y, z)` (ou `{x, y, z}` ou `[x, y, z]`) en `{ lat, lon }`
 * selon la convention trigonométrique exacte de `src/app-trains-patch.js`.
 */
export function xyzToLatLon(xOrVec, y, z) {
  let vx = xOrVec;
  let vy = y;
  let vz = z;

  if (Array.isArray(xOrVec)) {
    vx = xOrVec[0];
    vy = xOrVec[1];
    vz = xOrVec[2];
  } else if (xOrVec && typeof xOrVec === "object") {
    vx = xOrVec.x;
    vy = xOrVec.y;
    vz = xOrVec.z;
  }

  vx = Number(vx) || 0;
  vy = Number(vy) || 0;
  vz = Number(vz) || 0;

  const win = getWindowObj();
  if (win && win.__GOB_MATH__ && typeof win.__GOB_MATH__.xyzToLatLon === "function") {
    return win.__GOB_MATH__.xyzToLatLon(vx, vy, vz);
  }

  const len = Math.hypot(vx, vy, vz) || 1.0;
  const inv = 1.0 / len;
  const lat = Math.asin(clamp(vy * inv, -1.0, 1.0)) * RAD2DEG;
  let lon = Math.atan2(vz * inv, -vx * inv) * RAD2DEG - 180.0;
  while (lon < -180.0) lon += 360.0;
  while (lon > 180.0) lon -= 360.0;
  return { lat, lon };
}

/**
 * Algorithme de ray-casting (point-in-polygon) sur un anneau de sommets `[lon, lat]`.
 */
function pointInPolygonLonLat(lon, lat, ring) {
  if (!Array.isArray(ring) || ring.length < 3) {
    return false;
  }
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Teste si une coordonnée géographique `(lat, lon)` est située en France
 * métropolitaine ou en Corse.
 */
export function isPointInFrance(lat, lon) {
  const la = Number(lat);
  const lo = Number(lon);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) {
    return false;
  }

  // Bounding box rapide France métropolitaine + Corse
  if (la < 41.2 || la > 51.2 || lo < -5.3 || lo > 9.7) {
    return false;
  }

  const contours = getFranceContours();
  const metropolePoly =
    contours?.polygons?.metropole || FALLBACK_FRANCE_CONTOURS.polygons.metropole;
  const corsePoly =
    contours?.polygons?.corse || FALLBACK_FRANCE_CONTOURS.polygons.corse;

  if (pointInPolygonLonLat(lo, la, metropolePoly)) {
    return true;
  }
  if (lo >= 8.45 && la <= 43.15 && pointInPolygonLonLat(lo, la, corsePoly)) {
    return true;
  }

  // Vérification complémentaire sur les polygones de secours si un polygone externe diffère sur la côte
  if (
    metropolePoly !== FALLBACK_FRANCE_CONTOURS.polygons.metropole &&
    pointInPolygonLonLat(lo, la, FALLBACK_FRANCE_CONTOURS.polygons.metropole)
  ) {
    return true;
  }

  const win = getWindowObj();
  if (win && win.__GOB_MATH__ && typeof win.__GOB_MATH__.computeFranceMask === "function") {
    try {
      if (win.__GOB_MATH__.computeFranceMask(la, lo) > 0.45) {
        return true;
      }
    } catch (_err) {
      // Ignore
    }
  }

  return false;
}

/**
 * Teste si un sommet 3D `(x, y, z)` (ou `{x, y, z}` ou `[x, y, z]`) sur la sphère
 * unité appartient à la France métropolitaine ou à la Corse.
 */
export function is3DVertexInFrance(x, y, z) {
  const { lat, lon } = xyzToLatLon(x, y, z);
  return isPointInFrance(lat, lon);
}

function dispatchCameraModeEvent(mode, preset) {
  const win = getWindowObj();
  if (!win || typeof win.dispatchEvent !== "function") {
    return;
  }
  try {
    if (typeof CustomEvent === "function") {
      win.dispatchEvent(
        new CustomEvent("gob:camera-mode", {
          detail: { mode, preset },
        })
      );
    }
  } catch (_err) {
    // Ignore en environnement restreint
  }
}

/**
 * Oriente la caméra vers une coordonnée `(lat, lon, dist)` quelconque.
 */
export function focusLocation(lat, lon, dist = 1.22, opts = {}) {
  const targetLat = Number.isFinite(Number(lat)) ? Number(lat) : FRANCE_CAMERA_PRESET.lat;
  const targetLon = Number.isFinite(Number(lon)) ? Number(lon) : FRANCE_CAMERA_PRESET.lon;
  const targetDist = Number.isFinite(Number(dist)) ? Number(dist) : FRANCE_CAMERA_PRESET.dist;
  const win = getWindowObj();
  if (win && typeof win.__GOB_FLY_TO__ === "function") {
    win.__GOB_FLY_TO__(targetLat, targetLon, targetDist, opts);
  }
  return { lat: targetLat, lon: targetLon, dist: targetDist, opts };
}

/**
 * Cadre la caméra en vue Carte de Franceplein écran (`dist = 1.22`).
 */
export function focusFranceMap(opts = {}) {
  const win = getWindowObj();
  if (win) {
    if (typeof win.__GOB_VIEW_FRANCE__ === "function") {
      win.__GOB_VIEW_FRANCE__(opts);
    } else if (typeof win.__GOB_FLY_TO__ === "function") {
      win.__GOB_FLY_TO__(
        FRANCE_CAMERA_PRESET.lat,
        FRANCE_CAMERA_PRESET.lon,
        FRANCE_CAMERA_PRESET.dist,
        opts
      );
    }
  }
  dispatchCameraModeEvent("france", FRANCE_CAMERA_PRESET);
  return { mode: "france", ...FRANCE_CAMERA_PRESET };
}

/**
 * Cadre la caméra en vue Sphère Monde (`dist = 2.42`) avec la France mise en valeur.
 */
export function focusWorldSphere(opts = {}) {
  const win = getWindowObj();
  if (win) {
    if (typeof win.__GOB_VIEW_WORLD__ === "function") {
      win.__GOB_VIEW_WORLD__(opts);
    } else if (typeof win.__GOB_FLY_TO__ === "function") {
      win.__GOB_FLY_TO__(
        WORLD_CAMERA_PRESET.lat,
        WORLD_CAMERA_PRESET.lon,
        WORLD_CAMERA_PRESET.dist,
        opts
      );
    }
  }
  dispatchCameraModeEvent("world", WORLD_CAMERA_PRESET);
  return { mode: "world", ...WORLD_CAMERA_PRESET };
}

/**
 * Cadre la caméra à l'échelle européenne (`dist = 1.62`).
 */
export function focusEuropeMap(opts = {}) {
  focusLocation(
    EUROPE_CAMERA_PRESET.lat,
    EUROPE_CAMERA_PRESET.lon,
    EUROPE_CAMERA_PRESET.dist,
    opts
  );
  dispatchCameraModeEvent("europe", EUROPE_CAMERA_PRESET);
  return { mode: "europe", ...EUROPE_CAMERA_PRESET };
}

/**
 * Projette une coordonnée `(lat, lon, radius)` en coordonnées écran 2D.
 * Utilise `window.__GOB_PROJECT_LATLON__` si disponible, sinon calcule une
 * projection perspective sphérique de secours centrée sur la caméra active.
 */
export function projectGeoPoint(lat, lon, radius = 1.0018) {
  const win = getWindowObj();
  if (win && typeof win.__GOB_PROJECT_LATLON__ === "function") {
    return win.__GOB_PROJECT_LATLON__(lat, lon, radius);
  }

  const r = Number.isFinite(Number(radius)) ? Number(radius) : 1.0018;
  const p = latLonToXYZ(lat, lon, r);

  const camState = win?.__GOB_CAMERA_MATRICES__ || null;
  const camLat = Number.isFinite(camState?.lat) ? camState.lat : FRANCE_CAMERA_PRESET.lat;
  const camLon = Number.isFinite(camState?.lon) ? camState.lon : FRANCE_CAMERA_PRESET.lon;
  const camDist = Number.isFinite(camState?.dist) ? camState.dist : FRANCE_CAMERA_PRESET.dist;
  const vw = Number.isFinite(camState?.viewportWidth) && camState.viewportWidth > 0 ? camState.viewportWidth : 1440;
  const vh = Number.isFinite(camState?.viewportHeight) && camState.viewportHeight > 0 ? camState.viewportHeight : 900;

  const eye = latLonToXYZ(camLat, camLon, camDist);
  const eyeLen = Math.hypot(eye.x, eye.y, eye.z) || 1.0;
  const zx = eye.x / eyeLen;
  const zy = eye.y / eyeLen;
  const zz = eye.z / eyeLen;

  let ux = 0.0;
  let uy = 1.0;
  let uz = 0.0;
  if (Math.abs(zy) > 0.995) {
    ux = 1.0;
    uy = 0.0;
    uz = 0.0;
  }

  let xx = uy * zz - uz * zy;
  let xy = uz * zx - ux * zz;
  let xz = ux * zy - uy * zx;
  const xLen = Math.hypot(xx, xy, xz) || 1.0;
  xx /= xLen;
  xy /= xLen;
  xz /= xLen;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  // Vecteur point -> caméra pour le test d'horizon
  const vx = eye.x - p.x;
  const vy = eye.y - p.y;
  const vz = eye.z - p.z;
  const invR = 1.0 / (r || 1.0);
  const horizonDot = (p.x * vx + p.y * vy + p.z * vz) * invR;
  const frontFacing = horizonDot > 0.0;

  // Coordonnées dans le repère caméra
  const relX = p.x - eye.x;
  const relY = p.y - eye.y;
  const relZ = p.z - eye.z;
  const camX = xx * relX + xy * relY + xz * relZ;
  const camY = yx * relX + yy * relY + yz * relZ;
  const camZ = zx * relX + zy * relY + zz * relZ;

  const depth = -camZ;
  if (depth <= 0.0001) {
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
      depth,
      horizonDot,
    };
  }

  const fovRad = 42.0 * DEG2RAD;
  const f = 1.0 / Math.tan(fovRad * 0.5);
  const aspect = vw / Math.max(vh, 1);
  const ndcX = (camX * (f / aspect)) / depth;
  const ndcY = (camY * f) / depth;
  const ndcZ = clamp((depth - 0.05) / 10.0, -1.0, 1.0);

  const screenX = (ndcX * 0.5 + 0.5) * vw;
  const screenY = (-ndcY * 0.5 + 0.5) * vh;
  const visible =
    frontFacing &&
    screenX >= -64 &&
    screenX <= vw + 64 &&
    screenY >= -64 &&
    screenY <= vh + 64;

  return {
    screenX,
    screenY,
    x: p.x,
    y: p.y,
    z: p.z,
    ndcX,
    ndcY,
    ndcZ,
    visible: Boolean(visible),
    depth,
    horizonDot,
  };
}

/**
 * Trace un chemin 2D projeté à partir d'une liste de sommets `[lon, lat]`.
 * Retourne le nombre de sommets visibles tracés.
 */
function traceProjectedPath(ctx, coords, radius, closeLoop = false) {
  if (!Array.isArray(coords) || coords.length < 2) {
    return 0;
  }
  ctx.beginPath();
  let visibleCount = 0;
  let penDown = false;

  for (let i = 0; i < coords.length; i++) {
    const pt = coords[i];
    if (!pt || pt.length < 2) continue;
    const proj = projectGeoPoint(pt[1], pt[0], radius);
    if (proj && proj.visible && Number.isFinite(proj.screenX) && Number.isFinite(proj.screenY)) {
      if (!penDown) {
        ctx.moveTo(proj.screenX, proj.screenY);
        penDown = true;
      } else {
        ctx.lineTo(proj.screenX, proj.screenY);
      }
      visibleCount++;
    } else {
      penDown = false;
    }
  }

  if (closeLoop && visibleCount >= 3 && typeof ctx.closePath === "function") {
    ctx.closePath();
  }
  return visibleCount;
}

/**
 * Dessine une pilule à coins arrondis compatible avec tous les contextes Canvas 2D.
 */
function traceRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, radius);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  if (typeof ctx.closePath === "function") {
    ctx.closePath();
  }
}

/**
 * Dessine la surcouche géographique de la France sur le Canvas 2D :
 *  1. Contours des 13 régions françaises
 *  2. Fleuves principaux (quand `dist < 1.95`)
 *  3. Liseré lumineux des frontières de la France (Métropole + Corse)
 *  4. Noms de régions discrets (quand `dist < 1.55`)
 *  5. Badge Callout `"FRANCE MÉTROPOLITAINE • RÉSEAU FERRÉ NATIONAL"` en vue Sphère Monde (`dist > 1.85`)
 */
export function renderFranceOverlay2D(ctx, viewportWidth, viewportHeight, cameraDist) {
  if (!ctx || !(viewportWidth > 0) || !(viewportHeight > 0)) {
    return;
  }

  const win = getWindowObj();
  const dist = Number.isFinite(cameraDist)
    ? Number(cameraDist)
    : Number.isFinite(win?.__GOB_CAMERA_MATRICES__?.dist)
      ? Number(win.__GOB_CAMERA_MATRICES__.dist)
      : FRANCE_CAMERA_PRESET.dist;

  const isWorldView = dist > 1.85;
  const contours = getFranceContours();
  const regions = Array.isArray(contours?.regions)
    ? contours.regions
    : FALLBACK_FRANCE_CONTOURS.regions;
  const rivers = Array.isArray(contours?.rivers)
    ? contours.rivers
    : FALLBACK_FRANCE_CONTOURS.rivers;
  const metropolePoly =
    contours?.polygons?.metropole || FALLBACK_FRANCE_CONTOURS.polygons.metropole;
  const corsePoly =
    contours?.polygons?.corse || FALLBACK_FRANCE_CONTOURS.polygons.corse;

  if (typeof ctx.save === "function") {
    ctx.save();
  }

  try {
    // ------------------------------------------------------------------------
    // 1. Contours des 13 régions françaises (radius = 1.0014)
    // ------------------------------------------------------------------------
    ctx.strokeStyle = isWorldView
      ? "rgba(148, 163, 184, 0.16)"
      : "rgba(148, 163, 184, 0.28)";
    ctx.lineWidth = isWorldView ? 0.6 : 0.9;
    if (typeof ctx.setLineDash === "function") {
      ctx.setLineDash(isWorldView ? [] : [3, 3]);
    }

    for (let i = 0; i < regions.length; i++) {
      const reg = regions[i];
      if (!reg || !Array.isArray(reg.polygon)) continue;
      const count = traceProjectedPath(ctx, reg.polygon, 1.0014, true);
      if (count >= 2) {
        ctx.stroke();
      }
    }

    if (typeof ctx.setLineDash === "function") {
      ctx.setLineDash([]);
    }

    // ------------------------------------------------------------------------
    // 2. Fleuves principaux (quand dist < 1.95)
    // ------------------------------------------------------------------------
    if (dist < 1.95 && Array.isArray(rivers)) {
      ctx.strokeStyle = "rgba(56, 189, 248, 0.22)";
      ctx.lineWidth = 1.1;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      for (let i = 0; i < rivers.length; i++) {
        const river = rivers[i];
        if (!river || !Array.isArray(river.coordinates)) continue;
        // En dézoom intermédiaire, on privilégie les 5 grands fleuves (rank <= 1)
        if (dist > 1.52 && river.rank && river.rank > 1) continue;
        const count = traceProjectedPath(ctx, river.coordinates, 1.0015, false);
        if (count >= 2) {
          ctx.stroke();
        }
      }
    }

    // ------------------------------------------------------------------------
    // 3. Liseré lumineux des frontières de la France (Métropole + Corse)
    // ------------------------------------------------------------------------
    const nationalPolygons = [metropolePoly, corsePoly];
    for (let i = 0; i < nationalPolygons.length; i++) {
      const poly = nationalPolygons[i];
      const count = traceProjectedPath(ctx, poly, 1.0018, true);
      if (count < 3) continue;

      if (isWorldView && typeof ctx.fill === "function") {
        ctx.fillStyle = "rgba(226, 232, 240, 0.08)";
        ctx.fill();
      }

      // Halo externe doux
      ctx.strokeStyle = "rgba(82, 178, 255, 0.28)";
      ctx.lineWidth = isWorldView ? 3.2 : 2.6;
      ctx.lineJoin = "round";
      ctx.stroke();

      // Liseré net lumineux
      ctx.strokeStyle = isWorldView
        ? "rgba(238, 242, 255, 0.85)"
        : "rgba(226, 232, 240, 0.65)";
      ctx.lineWidth = isWorldView ? 1.5 : 1.25;
      ctx.stroke();
    }

    // ------------------------------------------------------------------------
    // 4. Noms de régions discrets (quand dist < 1.55)
    // ------------------------------------------------------------------------
    if (dist < 1.55 && typeof ctx.fillText === "function") {
      ctx.font = "600 10px Inter, sans-serif";
      ctx.fillStyle = "rgba(203, 213, 225, 0.32)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let i = 0; i < regions.length; i++) {
        const reg = regions[i];
        if (!reg || !Array.isArray(reg.center) || !reg.name) continue;
        const proj = projectGeoPoint(reg.center[1], reg.center[0], 1.002);
        if (!proj || !proj.visible) continue;
        ctx.fillText(String(reg.name).toUpperCase(), proj.screenX, proj.screenY);
      }
    }

    // ------------------------------------------------------------------------
    // 5. Badge Callout en vue Sphère Monde (dist > 1.85)
    // ------------------------------------------------------------------------
    if (isWorldView) {
      const anchor = projectGeoPoint(46.6, 2.35, 1.003);
      if (anchor && anchor.visible) {
        const ax = anchor.screenX;
        const ay = anchor.screenY;

        // Anneau radar discret autour du centre de la France
        if (typeof ctx.arc === "function") {
          ctx.beginPath();
          ctx.arc(ax, ay, 8.5, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(82, 178, 255, 0.45)";
          ctx.lineWidth = 1.2;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(ax, ay, 2.8, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(116, 206, 255, 0.95)";
          if (typeof ctx.fill === "function") {
            ctx.fill();
          }
        }

        const labelText = "FRANCE MÉTROPOLITAINE • RÉSEAU FERRÉ NATIONAL";
        ctx.font = "600 10.5px Inter, system-ui, sans-serif";
        const measuredWidth =
          typeof ctx.measureText === "function"
            ? ctx.measureText(labelText).width
            : labelText.length * 6.2;
        const pillW = Math.max(276, Math.ceil(measuredWidth + 34));
        const pillH = 26;

        // Orientation vers le haut-droite par défaut, ou haut-gauche si proche du bord droit
        const placeLeft = ax + 38 + pillW > viewportWidth - 20;
        const elbowX = placeLeft ? ax - 26 : ax + 26;
        const elbowY = Math.max(36, ay - 28);
        const pillX = placeLeft
          ? Math.max(12, elbowX - pillW)
          : Math.min(viewportWidth - pillW - 12, elbowX);
        const pillY = elbowY - pillH * 0.5;

        // Ligne de renvoi diagonale + palier horizontal
        ctx.beginPath();
        ctx.moveTo(ax + (placeLeft ? -6 : 6), ay - 6);
        ctx.lineTo(elbowX, elbowY);
        ctx.lineTo(placeLeft ? elbowX - 8 : elbowX + 8, elbowY);
        ctx.strokeStyle = "rgba(82, 178, 255, 0.62)";
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // Pilule vitrée sombre
        traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 13);
        ctx.fillStyle = "rgba(10, 14, 24, 0.86)";
        if (typeof ctx.fill === "function") {
          ctx.fill();
        }
        ctx.strokeStyle = "rgba(82, 178, 255, 0.45)";
        ctx.lineWidth = 1.1;
        ctx.stroke();

        // Pastille lumineuse cyan en tête de pilule
        const dotX = pillX + 13;
        const dotY = pillY + pillH * 0.5;
        if (typeof ctx.arc === "function") {
          ctx.beginPath();
          ctx.arc(dotX, dotY, 3.5, 0, Math.PI * 2);
          ctx.fillStyle = "#38BDF8";
          if (typeof ctx.fill === "function") {
            ctx.fill();
          }
        }

        // Texte du badge callout
        if (typeof ctx.fillText === "function") {
          ctx.fillStyle = "rgba(241, 245, 249, 0.96)";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillText(labelText, pillX + 23, dotY + 0.5);
        }
      }
    }
  } finally {
    if (typeof ctx.restore === "function") {
      ctx.restore();
    }
  }
}

/**
 * Initialise la surcouche France, déclenche le chargement asynchrone des contours
 * et expose l'API sur `window.__GOB_FRANCE_OVERLAY__` si `window` est présent.
 */
export async function initFranceOverlay(options = {}) {
  const url =
    options && typeof options.contoursUrl === "string"
      ? options.contoursUrl
      : "/data/globe/france-contours.json";

  const contours = await loadFranceContours(url);

  if (options && options.initialMode === "world") {
    focusWorldSphere({ instant: Boolean(options.instant) });
  } else if (options && options.initialMode === "europe") {
    focusEuropeMap({ instant: Boolean(options.instant) });
  } else if (options && options.focusFrance) {
    focusFranceMap({ instant: Boolean(options.instant) });
  }

  return {
    status: "ready",
    preset: FRANCE_CAMERA_PRESET,
    worldPreset: WORLD_CAMERA_PRESET,
    europePreset: EUROPE_CAMERA_PRESET,
    contours,
  };
}

/**
 * Alias synchrone/amorce pour le montage de la surcouche France.
 */
export function mountFranceOverlay(options = {}) {
  loadFranceContours(
    options && typeof options.contoursUrl === "string"
      ? options.contoursUrl
      : "/data/globe/france-contours.json"
  );
  return {
    status: "mounted",
    preset: FRANCE_CAMERA_PRESET,
    worldPreset: WORLD_CAMERA_PRESET,
    europePreset: EUROPE_CAMERA_PRESET,
    contours: getFranceContours(),
  };
}

const FranceOverlayAPI = Object.freeze({
  FRANCE_CAMERA_PRESET,
  WORLD_CAMERA_PRESET,
  EUROPE_CAMERA_PRESET,
  FALLBACK_FRANCE_CONTOURS,
  getFranceContours,
  loadFranceContours,
  latLonToXYZ,
  xyzToLatLon,
  isPointInFrance,
  is3DVertexInFrance,
  focusFranceMap,
  focusWorldSphere,
  focusEuropeMap,
  focusLocation,
  projectGeoPoint,
  renderFranceOverlay2D,
  initFranceOverlay,
  mountFranceOverlay,
});

// Auto-attachement sur `window` dans le navigateur dès l'import du module
const win = getWindowObj();
if (win) {
  win.__GOB_FRANCE_OVERLAY__ = FranceOverlayAPI;
  if (!win.__GOB_FRANCE_CONTOURS__) {
    win.__GOB_FRANCE_CONTOURS__ = FALLBACK_FRANCE_CONTOURS;
  }
  loadFranceContours("/data/globe/france-contours.json");
}

export default FranceOverlayAPI;
