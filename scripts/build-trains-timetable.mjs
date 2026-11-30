#!/usr/bin/env node
/**
 * scripts/build-trains-timetable.mjs
 *
 * Génère public/data/trains-schedule.json (~600 trains quotidiens de 05:00 à 23:50)
 * à partir des jeux de données SNCF Open Data (TGVmax & Régularité mensuelle TGV AQST)
 * avec repli déterministe hors-ligne et tracés ferroviaires 100% terrestres (20 à 60 waypoints).
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const OUTPUT_PATH = path.join(ROOT_DIR, "public", "data", "trains-schedule.json");

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;

const OPENDATA_TGVMAX_URL =
  "https://ressources.data.sncf.com/api/explore/v2.1/catalog/datasets/tgvmax/records?limit=100";
const OPENDATA_AQST_URL =
  "https://ressources.data.sncf.com/api/explore/v2.1/catalog/datasets/regularite-mensuelle-tgv-aqst/records?limit=50";
const OPENDATA_TIMEOUT_MS = 4000;

export const BRAND_METADATA = Object.freeze({
  tgv_inoui: Object.freeze({
    id: "tgv_inoui",
    label: "TGV INOUI",
    color: "#E05206",
    maxSpeedKmh: 320,
  }),
  ouigo: Object.freeze({
    id: "ouigo",
    label: "OUIGO",
    color: "#E91E8C",
    maxSpeedKmh: 300,
  }),
  eurostar: Object.freeze({
    id: "eurostar",
    label: "Eurostar",
    color: "#EAB308",
    maxSpeedKmh: 300,
  }),
  lyria: Object.freeze({
    id: "lyria",
    label: "TGV Lyria",
    color: "#EF4444",
    maxSpeedKmh: 300,
  }),
  intercites: Object.freeze({
    id: "intercites",
    label: "Intercités",
    color: "#10B981",
    maxSpeedKmh: 200,
  }),
  ter: Object.freeze({
    id: "ter",
    label: "TER",
    color: "#3B82F6",
    maxSpeedKmh: 160,
  }),
});

export function formatMinutesToHHMM(minutes) {
  const rounded = Math.round(Number(minutes) || 0);
  const wrapped = ((rounded % 1440) + 1440) % 1440;
  const hh = Math.floor(wrapped / 60);
  const mm = wrapped % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export function haversineDistanceKm(lon1, lat1, lon2, lat2) {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const rLat1 = lat1 * DEG_TO_RAD;
  const rLat2 = lat2 * DEG_TO_RAD;
  const sinDLat = Math.sin(dLat * 0.5);
  const sinDLon = Math.sin(dLon * 0.5);
  const a =
    sinDLat * sinDLat +
    Math.cos(rLat1) * Math.cos(rLat2) * sinDLon * sinDLon;
  const c = 2 * Math.atan2(Math.sqrt(Math.max(0, a)), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_KM * c;
}

// ============================================================================
// 1. CATALOGUE COMPLET DES 77 GARES FRANÇAISES & EUROPÉENNES
// ============================================================================

export const STATIONS = [
  // Gares parisiennes & Hubs Île-de-France
  { code: "FRPNO", id: "FRPNO", name: "Paris Gare du Nord", city: "Paris", lat: 48.8809, lon: 2.3553, isHub: true },
  { code: "FRPLY", id: "FRPLY", name: "Paris Gare de Lyon", city: "Paris", lat: 48.8443, lon: 2.3735, isHub: true },
  { code: "FRPMO", id: "FRPMO", name: "Paris Montparnasse", city: "Paris", lat: 48.8412, lon: 2.3205, isHub: true },
  { code: "FRPES", id: "FRPES", name: "Paris Gare de l'Est", city: "Paris", lat: 48.8768, lon: 2.3593, isHub: true },
  { code: "FRPSL", id: "FRPSL", name: "Paris Saint-Lazare", city: "Paris", lat: 48.8762, lon: 2.3253, isHub: true },
  { code: "FRPAZ", id: "FRPAZ", name: "Paris Austerlitz", city: "Paris", lat: 48.8422, lon: 2.3659, isHub: true },
  { code: "FRMLV", id: "FRMLV", name: "Marne-la-Vallée Chessy", city: "Marne-la-Vallée", lat: 48.8698, lon: 2.7828, isHub: true },
  { code: "FRCDG", id: "FRCDG", name: "Aéroport CDG 2 TGV", city: "Roissy-en-France", lat: 49.0047, lon: 2.5708, isHub: true },
  { code: "FRMSY", id: "FRMSY", name: "Massy TGV", city: "Massy", lat: 48.7258, lon: 2.2612, isHub: true },

  // Grands hubs régionaux
  { code: "FRLPD", id: "FRLPD", name: "Lyon Part-Dieu", city: "Lyon", lat: 45.7606, lon: 4.8594, isHub: true },
  { code: "FRLPE", id: "FRLPE", name: "Lyon Perrache", city: "Lyon", lat: 45.7485, lon: 4.8257, isHub: false },
  { code: "FRMSC", id: "FRMSC", name: "Marseille Saint-Charles", city: "Marseille", lat: 43.3028, lon: 5.3806, isHub: true },
  { code: "FRBSJ", id: "FRBSJ", name: "Bordeaux Saint-Jean", city: "Bordeaux", lat: 44.8258, lon: -0.5561, isHub: true },
  { code: "FRLLE", id: "FRLLE", name: "Lille Europe", city: "Lille", lat: 50.6394, lon: 3.0752, isHub: true },
  { code: "FRLFL", id: "FRLFL", name: "Lille Flandres", city: "Lille", lat: 50.6366, lon: 3.0699, isHub: true },
  { code: "FRSXB", id: "FRSXB", name: "Strasbourg", city: "Strasbourg", lat: 48.5850, lon: 7.7345, isHub: true },
  { code: "FRRNS", id: "FRRNS", name: "Rennes", city: "Rennes", lat: 48.1033, lon: -1.6724, isHub: true },
  { code: "FRNTE", id: "FRNTE", name: "Nantes", city: "Nantes", lat: 47.2173, lon: -1.5419, isHub: true },
  { code: "FRTLS", id: "FRTLS", name: "Toulouse Matabiau", city: "Toulouse", lat: 43.6112, lon: 1.4536, isHub: true },
  { code: "FRNCE", id: "FRNCE", name: "Nice-Ville", city: "Nice", lat: 43.7045, lon: 7.2619, isHub: true },
  { code: "FRMPL", id: "FRMPL", name: "Montpellier Saint-Roch", city: "Montpellier", lat: 43.6047, lon: 3.8807, isHub: true },

  // Sud-Est, Vallée du Rhône, Provence, Côte d'Azur & Arc Méditerranéen
  { code: "FRDJN", id: "FRDJN", name: "Dijon-Ville", city: "Dijon", lat: 47.3234, lon: 5.0272, isHub: true },
  { code: "FRVLA", id: "FRVLA", name: "Valence TGV", city: "Valence", lat: 44.9914, lon: 4.9786, isHub: false },
  { code: "FRAVG", id: "FRAVG", name: "Avignon TGV", city: "Avignon", lat: 43.9216, lon: 4.7860, isHub: false },
  { code: "FRADE", id: "FRADE", name: "Aix-en-Provence TGV", city: "Aix-en-Provence", lat: 43.4552, lon: 5.3175, isHub: false },
  { code: "FRTLN", id: "FRTLN", name: "Toulon", city: "Toulon", lat: 43.1283, lon: 5.9294, isHub: false },
  { code: "FRCNS", id: "FRCNS", name: "Cannes", city: "Cannes", lat: 43.5539, lon: 7.0197, isHub: false },
  { code: "FRNIM", id: "FRNIM", name: "Nîmes", city: "Nîmes", lat: 43.8323, lon: 4.3658, isHub: false },
  { code: "FRBZR", id: "FRBZR", name: "Béziers", city: "Béziers", lat: 43.3364, lon: 3.2189, isHub: false },
  { code: "FRNRB", id: "FRNRB", name: "Narbonne", city: "Narbonne", lat: 43.1904, lon: 3.0058, isHub: false },
  { code: "FRPGF", id: "FRPGF", name: "Perpignan", city: "Perpignan", lat: 42.6961, lon: 2.8794, isHub: false },

  // Alpes & Auvergne-Rhône-Alpes
  { code: "FRGNB", id: "FRGNB", name: "Grenoble", city: "Grenoble", lat: 45.1915, lon: 5.7145, isHub: true },
  { code: "FRCHY", id: "FRCHY", name: "Chambéry - Challes-les-Eaux", city: "Chambéry", lat: 45.5711, lon: 5.9197, isHub: false },
  { code: "FRNCY", id: "FRNCY", name: "Annecy", city: "Annecy", lat: 45.9022, lon: 6.1219, isHub: false },
  { code: "FRSET", id: "FRSET", name: "Saint-Étienne Châteaucreux", city: "Saint-Étienne", lat: 45.4436, lon: 4.4003, isHub: false },

  // Atlantique, Sud-Ouest, Pays Basque & Pyrénées
  { code: "FRSPDC", id: "FRSPDC", name: "Saint-Pierre-des-Corps", city: "Tours", lat: 47.3861, lon: 0.7236, isHub: true },
  { code: "FRPOC", id: "FRPOC", name: "Poitiers", city: "Poitiers", lat: 46.5821, lon: 0.3335, isHub: false },
  { code: "FRANG", id: "FRANG", name: "Angoulême", city: "Angoulême", lat: 45.6534, lon: 0.1669, isHub: false },
  { code: "FRLRH", id: "FRLRH", name: "La Rochelle-Ville", city: "La Rochelle", lat: 46.1525, lon: -1.1450, isHub: false },
  { code: "FRARC", id: "FRARC", name: "Arcachon", city: "Arcachon", lat: 44.6592, lon: -1.1653, isHub: false },
  { code: "FRDAX", id: "FRDAX", name: "Dax", city: "Dax", lat: 43.7189, lon: -1.0497, isHub: false },
  { code: "FRBAY", id: "FRBAY", name: "Bayonne", city: "Bayonne", lat: 43.4967, lon: -1.4703, isHub: false },
  { code: "FRBIQ", id: "FRBIQ", name: "Biarritz", city: "Biarritz", lat: 43.4594, lon: -1.5458, isHub: false },
  { code: "FRHDY", id: "FRHDY", name: "Hendaye", city: "Hendaye", lat: 43.3531, lon: -1.7822, isHub: false },
  { code: "FRPAU", id: "FRPAU", name: "Pau", city: "Pau", lat: 43.2917, lon: -0.3694, isHub: false },

  // Bretagne & Pays de la Loire
  { code: "FRLMN", id: "FRLMN", name: "Le Mans", city: "Le Mans", lat: 47.9956, lon: 0.1925, isHub: true },
  { code: "FRAGR", id: "FRAGR", name: "Angers Saint-Laud", city: "Angers", lat: 47.4647, lon: -0.5564, isHub: false },
  { code: "FRBES", id: "FRBES", name: "Brest", city: "Brest", lat: 48.3878, lon: -4.4803, isHub: false },
  { code: "FRUIP", id: "FRUIP", name: "Quimper", city: "Quimper", lat: 47.9944, lon: -4.0922, isHub: false },
  { code: "FRVNE", id: "FRVNE", name: "Vannes", city: "Vannes", lat: 47.6653, lon: -2.7525, isHub: false },
  { code: "FRLRT", id: "FRLRT", name: "Lorient", city: "Lorient", lat: 47.7556, lon: -3.3661, isHub: false },
  { code: "FRSML", id: "FRSML", name: "Saint-Malo", city: "Saint-Malo", lat: 48.6472, lon: -2.0039, isHub: false },

  // Grand Est & Rhin-Rhône
  { code: "FRRHE", id: "FRRHE", name: "Champagne-Ardenne TGV", city: "Reims", lat: 49.2147, lon: 3.9945, isHub: false },
  { code: "FRMTZ", id: "FRMTZ", name: "Metz-Ville", city: "Metz", lat: 49.1094, lon: 6.1772, isHub: true },
  { code: "FRENC", id: "FRENC", name: "Nancy-Ville", city: "Nancy", lat: 48.6897, lon: 6.1744, isHub: true },
  { code: "FRCLM", id: "FRCLM", name: "Colmar", city: "Colmar", lat: 48.0725, lon: 7.3469, isHub: false },
  { code: "FRMLH", id: "FRMLH", name: "Mulhouse-Ville", city: "Mulhouse", lat: 47.7425, lon: 7.3431, isHub: true },
  { code: "FRBFC", id: "FRBFC", name: "Besançon Franche-Comté TGV", city: "Besançon", lat: 47.3072, lon: 5.9536, isHub: false },
  { code: "FRBLF", id: "FRBLF", name: "Belfort-Montbéliard TGV", city: "Belfort", lat: 47.5853, lon: 6.8964, isHub: false },

  // Hauts-de-France & Normandie
  { code: "FRARR", id: "FRARR", name: "Arras", city: "Arras", lat: 50.2869, lon: 2.7814, isHub: false },
  { code: "FRAMI", id: "FRAMI", name: "Amiens", city: "Amiens", lat: 49.8906, lon: 2.3081, isHub: false },
  { code: "FRCAL", id: "FRCAL", name: "Calais-Fréthun", city: "Calais", lat: 50.9019, lon: 1.8119, isHub: false },
  { code: "FRDKK", id: "FRDKK", name: "Dunkerque", city: "Dunkerque", lat: 51.0306, lon: 2.3686, isHub: false },
  { code: "FRROU", id: "FRROU", name: "Rouen Rive-Droite", city: "Rouen", lat: 49.4488, lon: 1.0942, isHub: true },
  { code: "FRLEH", id: "FRLEH", name: "Le Havre", city: "Le Havre", lat: 49.4926, lon: 0.1251, isHub: false },
  { code: "FRCAE", id: "FRCAE", name: "Caen", city: "Caen", lat: 49.1764, lon: -0.3475, isHub: true },
  { code: "FRCHB", id: "FRCHB", name: "Cherbourg", city: "Cherbourg", lat: 49.6336, lon: -1.6214, isHub: false },

  // Centre-Val de Loire, Limousin & Massif Central
  { code: "FRORL", id: "FRORL", name: "Les Aubrais - Orléans", city: "Orléans", lat: 47.9267, lon: 1.9069, isHub: false },
  { code: "FRBRG", id: "FRBRG", name: "Bourges", city: "Bourges", lat: 47.0942, lon: 2.3944, isHub: false },
  { code: "FRNVS", id: "FRNVS", name: "Nevers", city: "Nevers", lat: 46.9872, lon: 3.1506, isHub: false },
  { code: "FRLMS", id: "FRLMS", name: "Limoges Bénédictins", city: "Limoges", lat: 45.8362, lon: 1.2676, isHub: true },
  { code: "FRCFE", id: "FRCFE", name: "Clermont-Ferrand", city: "Clermont-Ferrand", lat: 45.7789, lon: 3.1006, isHub: true },

  // Gares internationales (Royaume-Uni, Belgique, Pays-Bas, Suisse, Luxembourg)
  { code: "GBSPX", id: "GBSPX", name: "London St Pancras", city: "Londres", lat: 51.5315, lon: -0.1261, isHub: true },
  { code: "BEBMI", id: "BEBMI", name: "Bruxelles-Midi", city: "Bruxelles", lat: 50.8357, lon: 4.3365, isHub: true },
  { code: "NLRTD", id: "NLRTD", name: "Rotterdam Centraal", city: "Rotterdam", lat: 51.9244, lon: 4.4689, isHub: true },
  { code: "NLAMS", id: "NLAMS", name: "Amsterdam Centraal", city: "Amsterdam", lat: 52.3791, lon: 4.9003, isHub: true },
  { code: "CHGVA", id: "CHGVA", name: "Genève Cornavin", city: "Genève", lat: 46.2102, lon: 6.1424, isHub: true },
  { code: "CHLSN", id: "CHLSN", name: "Lausanne", city: "Lausanne", lat: 46.5168, lon: 6.6291, isHub: true },
  { code: "CHBSL", id: "CHBSL", name: "Bâle CFF", city: "Bâle", lat: 47.5476, lon: 7.5896, isHub: true },
  { code: "CHZRH", id: "CHZRH", name: "Zürich HB", city: "Zurich", lat: 47.3779, lon: 8.5403, isHub: true },
  { code: "LULUX", id: "LULUX", name: "Luxembourg", city: "Luxembourg", lat: 49.6000, lon: 6.1342, isHub: true },
];

const STATION_MAP = new Map(STATIONS.map((s) => [s.code, s]));

// ============================================================================
// 2. POINTS D'INFLEXION FERROVIAIRES 100% TERRESTRES ENTRE GARES
// ============================================================================

const DIRECT_SEGMENT_WAYPOINTS = {
  // Axe Sud-Est & LN1 / LN4 / LN5
  "FRPLY->FRLPD": [[2.62, 48.62], [3.15, 48.18], [3.85, 47.65], [4.35, 47.02], [4.78, 46.32]],
  "FRPLY->FRDJN": [[2.65, 48.55], [3.35, 48.05], [4.15, 47.62], [4.68, 47.42]],
  "FRMLV->FRLPD": [[2.95, 48.45], [3.42, 47.95], [4.08, 47.35], [4.68, 46.48]],
  "FRDJN->FRLPD": [[4.88, 47.02], [4.85, 46.62], [4.83, 46.15]],
  "FRLPD->FRLPE": [[4.842, 45.754]],
  "FRLPD->FRVLA": [[4.88, 45.52], [4.94, 45.24]],
  "FRVLA->FRAVG": [[4.92, 44.68], [4.84, 44.32]],
  "FRLPD->FRAVG": [[4.88, 45.45], [4.97, 44.99], [4.88, 44.45]],
  "FRAVG->FRADE": [[4.95, 43.78], [5.16, 43.61]],
  "FRADE->FRMSC": [[5.34, 43.39]],
  "FRAVG->FRMSC": [[4.96, 43.76], [5.18, 43.58], [5.31, 43.44]],

  // Côte d'Azur (100% terrestre par Aubagne, Cuers, Les Arcs-Draguignan, Estérel intérieur)
  "FRMSC->FRTLN": [[5.58, 43.29], [5.72, 43.23], [5.84, 43.17]],
  "FRTLN->FRCNS": [[6.08, 43.21], [6.28, 43.33], [6.48, 43.45], [6.68, 43.46], [6.88, 43.52]],
  "FRCNS->FRNCE": [[7.10, 43.58], [7.15, 43.65], [7.21, 43.68]],
  "FRMSC->FRNCE": [[5.58, 43.29], [5.92, 43.13], [6.22, 43.29], [6.48, 43.45], [6.76, 43.47], [7.01, 43.55], [7.15, 43.65]],

  // Arc Méditerranéen & Languedoc-Roussillon (100% terrestre au nord de Thau et Bages)
  "FRAVG->FRNIM": [[4.64, 43.82], [4.49, 43.83]],
  "FRVLA->FRNIM": [[4.88, 44.52], [4.75, 44.05], [4.54, 43.85]],
  "FRNIM->FRMPL": [[4.21, 43.74], [4.05, 43.67]],
  "FRAVG->FRMPL": [[4.62, 43.82], [4.36, 43.83], [4.12, 43.69]],
  "FRMPL->FRBZR": [[3.69, 43.52], [3.46, 43.38]],
  "FRBZR->FRNRB": [[3.12, 43.27]],
  "FRNRB->FRPGF": [[2.96, 43.04], [2.93, 42.88], [2.88, 42.77]],
  "FRMPL->FRMSC": [[4.12, 43.68], [4.36, 43.83], [4.63, 43.68], [5.01, 43.58], [5.23, 43.48]],
  "FRNRB->FRTLS": [[2.72, 43.21], [2.35, 43.22], [1.95, 43.32], [1.68, 43.46]],
  "FRMPL->FRTLS": [[3.68, 43.52], [3.22, 43.34], [3.00, 43.19], [2.35, 43.22], [1.82, 43.39]],

  // Alpes & Sillon Alpin
  "FRLPD->FRGNB": [[5.18, 45.62], [5.45, 45.48], [5.58, 45.34]],
  "FRLPD->FRCHY": [[5.18, 45.62], [5.48, 45.56], [5.72, 45.57]],
  "FRCHY->FRNCY": [[5.91, 45.69], [5.98, 45.79]],
  "FRGNB->FRCHY": [[5.82, 45.32], [5.95, 45.46]],
  "FRVLA->FRGNB": [[5.18, 45.05], [5.42, 45.14], [5.58, 45.21]],
  "FRLPD->FRSET": [[4.76, 45.59], [4.58, 45.51]],
  "FRLPE->FRSET": [[4.74, 45.58], [4.56, 45.50]],

  // Suisse (Lyria)
  "FRPLY->CHGVA": [[3.15, 48.18], [4.25, 47.15], [4.85, 46.32], [5.23, 46.20], [5.62, 46.16], [5.83, 46.11]],
  "FRLPD->CHGVA": [[5.15, 45.88], [5.38, 46.02], [5.68, 46.13], [5.85, 46.12]],
  "FRDJN->CHLSN": [[5.38, 47.08], [5.85, 46.92], [6.28, 46.78], [6.48, 46.65]],
  "CHGVA->CHLSN": [[6.22, 46.34], [6.42, 46.46]],
  "FRDJN->FRBFC": [[5.38, 47.25], [5.68, 47.28]],
  "FRBFC->FRBLF": [[6.28, 47.41], [6.62, 47.51]],
  "FRBLF->FRMLH": [[7.12, 47.65]],
  "FRDJN->FRMLH": [[5.58, 47.28], [6.25, 47.42], [6.88, 47.58]],
  "FRMLH->CHBSL": [[7.48, 47.64]],
  "CHBSL->CHZRH": [[7.85, 47.51], [8.18, 47.46]],
  "FRMLH->CHZRH": [[7.58, 47.55], [7.95, 47.49], [8.28, 47.44]],

  // Axe Atlantique, SEA, Bretagne, Pays de la Loire, Sud-Ouest (100% terrestre hors Golfe de Gascogne)
  "FRPMO->FRMSY": [[2.29, 48.78]],
  "FRPMO->FRSPDC": [[2.05, 48.55], [1.55, 48.12], [1.08, 47.72]],
  "FRMSY->FRSPDC": [[2.02, 48.48], [1.52, 48.08], [1.06, 47.70]],
  "FRSPDC->FRPOC": [[0.58, 47.12], [0.46, 46.84]],
  "FRPOC->FRANG": [[0.25, 46.28], [0.20, 45.95]],
  "FRANG->FRBSJ": [[0.02, 45.38], [-0.22, 45.10], [-0.42, 44.95]],
  "FRSPDC->FRBSJ": [[0.48, 46.92], [0.28, 46.32], [0.12, 45.62], [-0.24, 45.12]],
  "FRPMO->FRBSJ": [[1.85, 48.35], [1.15, 47.75], [0.55, 46.95], [0.22, 46.15], [-0.15, 45.35]],
  "FRPOC->FRLRH": [[0.02, 46.44], [-0.45, 46.32], [-0.79, 46.24]],
  "FRBSJ->FRARC": [[-0.68, 44.78], [-0.95, 44.64]],
  "FRBSJ->FRDAX": [[-0.75, 44.62], [-0.88, 44.22], [-0.94, 43.95]],
  "FRDAX->FRBAY": [[-1.18, 43.65], [-1.34, 43.56]],
  "FRBAY->FRBIQ": [[-1.51, 43.47]],
  "FRBIQ->FRHDY": [[-1.65, 43.39]],
  "FRDAX->FRPAU": [[-0.85, 43.55], [-0.62, 43.42]],
  "FRBSJ->FRTLS": [[-0.18, 44.55], [0.32, 44.28], [0.85, 44.02], [1.25, 43.82]],
  "FRPAU->FRTLS": [[-0.05, 43.22], [0.35, 43.12], [0.78, 43.18], [1.18, 43.42]],

  // Façade Atlantique Vendée / Charente-Maritime (strictement intérieur terres)
  "FRNTE->FRLRH": [[-1.42, 46.95], [-1.43, 46.67], [-1.18, 46.46], [-0.98, 46.29]],
  "FRLRH->FRBSJ": [[-0.95, 45.94], [-0.63, 45.74], [-0.45, 45.44], [-0.42, 45.12]],
  "FRNTE->FRBSJ": [[-1.43, 46.67], [-1.15, 46.38], [-0.95, 45.94], [-0.63, 45.74], [-0.44, 45.22]],

  // Bretagne & Pays de la Loire
  "FRPMO->FRLMN": [[1.95, 48.58], [1.35, 48.32], [0.75, 48.12]],
  "FRMSY->FRLMN": [[1.88, 48.52], [1.28, 48.28], [0.72, 48.10]],
  "FRLMN->FRRNS": [[-0.35, 48.06], [-0.78, 48.08], [-1.25, 48.09]],
  "FRPMO->FRRNS": [[1.65, 48.45], [0.85, 48.15], [0.19, 48.00], [-0.75, 48.07]],
  "FRLMN->FRAGR": [[-0.08, 47.78], [-0.32, 47.62]],
  "FRAGR->FRNTE": [[-0.88, 47.38], [-1.22, 47.30]],
  "FRPMO->FRNTE": [[1.65, 48.45], [0.75, 48.10], [-0.15, 47.72], [-0.85, 47.38]],
  "FRSPDC->FRAGR": [[0.32, 47.38], [-0.12, 47.42]],
  "FRRNS->FRNTE": [[-1.72, 47.82], [-1.75, 47.55], [-1.64, 47.38]],
  "FRRNS->FRSML": [[-1.68, 48.32], [-1.76, 48.52]],
  "FRRNS->FRBES": [[-2.15, 48.28], [-2.76, 48.50], [-3.15, 48.56], [-3.82, 48.57], [-4.22, 48.46]],
  "FRRNS->FRVNE": [[-1.95, 47.85], [-2.12, 47.66], [-2.45, 47.67]],
  "FRNTE->FRVNE": [[-1.88, 47.38], [-2.12, 47.46], [-2.45, 47.58]],
  "FRVNE->FRLRT": [[-2.99, 47.68], [-3.22, 47.76]],
  "FRLRT->FRUIP": [[-3.58, 47.86], [-3.85, 47.95]],

  // Interconnexion IDF & Nord / Eurostar
  "FRMSY->FRMLV": [[2.48, 48.68], [2.68, 48.76]],
  "FRMLV->FRCDG": [[2.69, 48.94]],
  "FRPNO->FRARR": [[2.45, 49.25], [2.58, 49.68], [2.72, 50.02]],
  "FRARR->FRLFL": [[2.88, 50.42], [2.98, 50.54]],
  "FRARR->FRLLE": [[2.88, 50.42], [2.99, 50.55]],
  "FRPNO->FRLFL": [[2.48, 49.35], [2.68, 49.88], [2.85, 50.32]],
  "FRPNO->FRLLE": [[2.48, 49.35], [2.68, 49.88], [2.86, 50.34]],
  "FRCDG->FRLLE": [[2.65, 49.45], [2.78, 49.95], [2.92, 50.38]],
  "FRLLE->FRCAL": [[2.72, 50.72], [2.28, 50.82]],
  "FRARR->FRCAL": [[2.45, 50.48], [2.12, 50.68]],
  "FRLFL->FRDKK": [[2.82, 50.74], [2.52, 50.88]],
  "FRARR->FRDKK": [[2.65, 50.55], [2.48, 50.82]],
  "FRCAL->GBSPX": [[1.62, 50.98], [1.18, 51.10], [0.68, 51.22], [0.22, 51.38]],
  "FRLLE->GBSPX": [[2.45, 50.78], [1.81, 50.90], [1.18, 51.10], [0.45, 51.32]],
  "FRLLE->BEBMI": [[3.45, 50.68], [3.88, 50.75]],
  "FRPNO->BEBMI": [[2.58, 49.45], [2.82, 50.05], [3.28, 50.48], [3.85, 50.72]],
  "BEBMI->NLRTD": [[4.42, 51.18], [4.48, 51.55]],
  "NLRTD->NLAMS": [[4.48, 52.12], [4.68, 52.28]],
  "FRPNO->FRAMI": [[2.38, 49.22], [2.34, 49.55]],
  "FRAMI->FRLFL": [[2.55, 50.12], [2.78, 50.38]],

  // Grand Est & Luxembourg
  "FRPES->FRRHE": [[2.85, 48.95], [3.42, 49.08]],
  "FRCDG->FRRHE": [[3.05, 49.08], [3.55, 49.15]],
  "FRRHE->FRMTZ": [[4.65, 49.12], [5.38, 49.08]],
  "FRRHE->FRENC": [[4.68, 48.95], [5.45, 48.82]],
  "FRRHE->FRSXB": [[4.85, 49.02], [5.85, 48.88], [6.85, 48.75], [7.35, 48.72]],
  "FRMTZ->FRSXB": [[6.68, 48.98], [7.18, 48.82], [7.48, 48.72]],
  "FRENC->FRSXB": [[6.68, 48.66], [7.18, 48.68]],
  "FRMTZ->LULUX": [[6.17, 49.32], [6.15, 49.46]],
  "FRMTZ->FRENC": [[6.12, 48.90]],
  "FRSXB->FRCLM": [[7.62, 48.38], [7.46, 48.21]],
  "FRCLM->FRMLH": [[7.32, 47.90]],
  "FRSXB->FRMLH": [[7.62, 48.38], [7.35, 48.07], [7.32, 47.90]],

  // Normandie (100% terrestre par la vallée de la Seine et l'isthme du Cotentin)
  "FRPSL->FRROU": [[1.95, 48.98], [1.55, 49.12], [1.22, 49.28]],
  "FRROU->FRLEH": [[0.78, 49.58], [0.45, 49.56]],
  "FRPSL->FRCAE": [[1.75, 48.99], [1.15, 49.02], [0.58, 49.09], [0.15, 49.14]],
  "FRCAE->FRCHB": [[-0.72, 49.26], [-1.08, 49.25], [-1.26, 49.32], [-1.46, 49.50]],

  // Centre, POLT, Auvergne & Transversales
  "FRPAZ->FRORL": [[2.22, 48.52], [2.05, 48.22]],
  "FRORL->FRSPDC": [[1.52, 47.75], [1.12, 47.55]],
  "FRORL->FRBRG": [[2.05, 47.62], [2.22, 47.34]],
  "FRBRG->FRLMS": [[1.95, 46.75], [1.58, 46.28]],
  "FRORL->FRLMS": [[1.88, 47.35], [1.62, 46.75], [1.42, 46.25]],
  "FRLMS->FRTLS": [[1.48, 45.15], [1.52, 44.45], [1.44, 44.02]],
  "FRPLY->FRNVS": [[2.68, 48.35], [2.78, 47.75], [2.98, 47.32]],
  "FRNVS->FRCFE": [[3.28, 46.55], [3.32, 46.12]],
  "FRNVS->FRDJN": [[3.65, 46.92], [4.35, 47.05]],
  "FRNTE->FRSPDC": [[-0.85, 47.38], [-0.15, 47.42], [0.32, 47.38]],
  "FRSPDC->FRBRG": [[1.28, 47.32], [1.85, 47.22]],
  "FRBRG->FRLPD": [[2.95, 46.85], [3.68, 46.35], [4.32, 45.98]],
  "FRCFE->FRLPD": [[3.55, 45.88], [4.05, 45.82], [4.48, 45.78]],
};

function getSegmentIntermediatePoints(codeA, codeB) {
  const forwardKey = `${codeA}->${codeB}`;
  if (DIRECT_SEGMENT_WAYPOINTS[forwardKey]) {
    return DIRECT_SEGMENT_WAYPOINTS[forwardKey];
  }
  const reverseKey = `${codeB}->${codeA}`;
  if (DIRECT_SEGMENT_WAYPOINTS[reverseKey]) {
    return [...DIRECT_SEGMENT_WAYPOINTS[reverseKey]].reverse();
  }
  return [];
}

/**
 * Construit une polyligne dense (entre 24 et 56 points [lon, lat]) pour une liste d'arrêts,
 * en passant exactement par chaque gare et chaque point d'inflexion ferroviaire terrestre.
 */
export function buildDenseTerrestrialWaypoints(stopCodes, targetTotalPoints = 40) {
  const controlChain = [];
  for (let i = 0; i < stopCodes.length; i++) {
    const st = STATION_MAP.get(stopCodes[i]);
    if (!st) continue;
    if (i > 0) {
      const prevCode = stopCodes[i - 1];
      const mids = getSegmentIntermediatePoints(prevCode, st.code);
      for (const pt of mids) {
        controlChain.push([Number(pt[0]), Number(pt[1])]);
      }
    }
    controlChain.push([Number(st.lon), Number(st.lat)]);
  }

  if (controlChain.length < 2) {
    return [[2.3735, 48.8443], [4.8594, 45.7606]];
  }

  // Calcul des longueurs de chaque sous-segment de la chaîne de contrôle
  const segLengths = [];
  let totalDist = 0;
  for (let i = 0; i < controlChain.length - 1; i++) {
    const [lon1, lat1] = controlChain[i];
    const [lon2, lat2] = controlChain[i + 1];
    const d = Math.max(0.1, haversineDistanceKm(lon1, lat1, lon2, lat2));
    segLengths.push(d);
    totalDist += d;
  }

  // Nombre de subdivisions souhaitées pour rester dans [24..54] points au total
  const clampedTarget = Math.max(26, Math.min(54, targetTotalPoints));
  const extraBudget = Math.max(controlChain.length, clampedTarget) - 1;

  const dense = [];
  for (let i = 0; i < controlChain.length - 1; i++) {
    const [lon1, lat1] = controlChain[i];
    const [lon2, lat2] = controlChain[i + 1];
    const ratio = segLengths[i] / Math.max(1, totalDist);
    const steps = Math.max(1, Math.round(ratio * extraBudget));
    for (let s = 0; s < steps; s++) {
      const f = s / steps;
      const lon = Number((lon1 + (lon2 - lon1) * f).toFixed(5));
      const lat = Number((lat1 + (lat2 - lat1) * f).toFixed(5));
      if (
        dense.length === 0 ||
        Math.abs(dense[dense.length - 1][0] - lon) > 1e-6 ||
        Math.abs(dense[dense.length - 1][1] - lat) > 1e-6
      ) {
        dense.push([lon, lat]);
      }
    }
  }

  const lastPt = controlChain[controlChain.length - 1];
  dense.push([Number(lastPt[0].toFixed(5)), Number(lastPt[1].toFixed(5))]);

  // Garantir strictement entre 20 et 60 points
  if (dense.length > 58) {
    const downsampled = [dense[0]];
    const keepCount = 52;
    for (let k = 1; k < keepCount - 1; k++) {
      const idx = Math.round((k / (keepCount - 1)) * (dense.length - 1));
      downsampled.push(dense[idx]);
    }
    downsampled.push(dense[dense.length - 1]);
    return downsampled;
  }

  while (dense.length < 22) {
    // Subdivise le plus long segment existant
    let maxIdx = 0;
    let maxLen = -1;
    for (let i = 0; i < dense.length - 1; i++) {
      const d = haversineDistanceKm(dense[i][0], dense[i][1], dense[i + 1][0], dense[i + 1][1]);
      if (d > maxLen) {
        maxLen = d;
        maxIdx = i;
      }
    }
    const midLon = Number(((dense[maxIdx][0] + dense[maxIdx + 1][0]) * 0.5).toFixed(5));
    const midLat = Number(((dense[maxIdx][1] + dense[maxIdx + 1][1]) * 0.5).toFixed(5));
    dense.splice(maxIdx + 1, 0, [midLon, midLat]);
  }

  return dense;
}
