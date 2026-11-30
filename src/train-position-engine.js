/**
 * Global Rail Backbone — Moteur Temps Réel des Positions & Horaires des Trains (France)
 * Compatible Navigateur (ES Module + window.TrainPositionEngine) et Node.js (async + sync).
 */

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export const BRAND_METADATA = Object.freeze({
  tgv_inoui: Object.freeze({
    id: "tgv_inoui",
    code: "TGV_INOUI",
    label: "TGV INOUI",
    shortLabel: "INOUI",
    color: "#E05206",
    accentColor: "#FF6B1A",
    maxSpeedKmh: 320,
    category: "Grande Vitesse",
  }),
  ouigo: Object.freeze({
    id: "ouigo",
    code: "OUIGO",
    label: "OUIGO",
    shortLabel: "OUIGO",
    color: "#E91E8C",
    accentColor: "#00B4D8",
    maxSpeedKmh: 300,
    category: "Grande Vitesse Low-Cost",
  }),
  eurostar: Object.freeze({
    id: "eurostar",
    code: "EUROSTAR",
    label: "Eurostar",
    shortLabel: "Eurostar",
    color: "#EAB308",
    accentColor: "#FDE047",
    maxSpeedKmh: 300,
    category: "International Grande Vitesse",
  }),
  lyria: Object.freeze({
    id: "lyria",
    code: "LYRIA",
    label: "TGV Lyria",
    shortLabel: "Lyria",
    color: "#EF4444",
    accentColor: "#F87171",
    maxSpeedKmh: 300,
    category: "Franco-Suisse Grande Vitesse",
  }),
  intercites: Object.freeze({
    id: "intercites",
    code: "INTERCITES",
    label: "Intercités",
    shortLabel: "Intercités",
    color: "#10B981",
    accentColor: "#34D399",
    maxSpeedKmh: 200,
    category: "Lignes Classiques Nationales",
  }),
  ter: Object.freeze({
    id: "ter",
    code: "TER",
    label: "TER",
    shortLabel: "TER",
    color: "#3B82F6",
    accentColor: "#60A5FA",
    maxSpeedKmh: 160,
    category: "Express Régional",
  }),
});

const BRAND_KEYS = Object.freeze(Object.keys(BRAND_METADATA));

// État interne du moteur
const engineState = {
  initialized: false,
  loadedFromFallback: false,
  meta: null,
  stations: [],
  stationByCode: new Map(),
  trains: [],
  trainById: new Map(),
  trainByNumber: new Map(),
  cablesById: new Map(),
  lastFileMtimeMs: 0,
};

/**
 * Supprime les accents et normalise une chaîne pour la recherche insensible à la casse.
 */
function normalizeText(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Normalise un identifiant ou libellé de compagnie vers l'une des 6 clés canoniques.
 */
export function normalizeBrand(rawBrand) {
  if (!rawBrand) return "tgv_inoui";
  const norm = normalizeText(rawBrand).replace(/\s+/g, "_");
  if (BRAND_METADATA[norm]) return norm;
  if (norm.includes("ouigo")) return "ouigo";
  if (norm.includes("eurostar") || norm.includes("thalys")) return "eurostar";
  if (norm.includes("lyria")) return "lyria";
  if (norm.includes("intercite") || norm === "ic" || norm.includes("corail")) return "intercites";
  if (norm === "ter" || norm.startsWith("ter_") || norm.includes("regional") || norm.includes("zou") || norm.includes("breizhgo")) {
    return "ter";
  }
  if (norm.includes("inoui") || norm.includes("tgv")) return "tgv_inoui";
  return "tgv_inoui";
}

/**
 * Convertit un nombre de minutes depuis minuit en chaîne "HH:MM".
 */
export function formatMinutesToHHMM(minutes) {
  if (!Number.isFinite(minutes)) return "00:00";
  const rounded = Math.round(minutes);
  const wrapped = ((rounded % 1440) + 1440) % 1440;
  const hh = Math.floor(wrapped / 60);
  const mm = wrapped % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/**
 * Convertit une entrée (nombre de minutes, "HH:MM", Date, ou null/undefined) en minutes [0..1440].
 */
export function parseTimeToMinutes(input) {
  if (typeof input === "number" && Number.isFinite(input)) {
    if (input >= 0 && input <= 1440) return input;
    return ((input % 1440) + 1440) % 1440;
  }
  if (input instanceof Date && !Number.isNaN(input.getTime())) {
    return input.getHours() * 60 + input.getMinutes() + input.getSeconds() / 60;
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    const match = /^(\d{1,2})\s*[:hH]\s*(\d{1,2})(?:\s*:\s*(\d{1,2}))?$/.exec(trimmed);
    if (match) {
      const hh = Number(match[1]);
      const mm = Number(match[2]);
      const ss = match[3] ? Number(match[3]) : 0;
      return ((hh * 60 + mm + ss / 60) % 1440 + 1440) % 1440;
    }
    const asNum = Number(trimmed);
    if (Number.isFinite(asNum)) {
      return ((asNum % 1440) + 1440) % 1440;
    }
  }
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
}

/**
 * Distance géodésique Haversine en kilomètres entre [lon1, lat1] et [lon2, lat2].
 */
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

/**
 * Cap géographique initial en degrés [0, 360) entre [lon1, lat1] et [lon2, lat2].
 */
export function computeBearingDeg(lon1, lat1, lon2, lat2) {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dLambda = (lon2 - lon1) * DEG_TO_RAD;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  if (Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12) return 0;
  const theta = Math.atan2(y, x) * RAD_TO_DEG;
  return ((theta % 360) + 360) % 360;
}

/**
 * Vérifie et normalise une paire de coordonnées en [lon, lat].
 */
function sanitizeCoordPair(pt) {
  if (!pt) return null;
  let lon;
  let lat;
  if (Array.isArray(pt) && pt.length >= 2) {
    lon = Number(pt[0]);
    lat = Number(pt[1]);
  } else if (typeof pt === "object") {
    lon = Number(pt.lon ?? pt.lng ?? pt.longitude);
    lat = Number(pt.lat ?? pt.latitude);
  } else {
    return null;
  }
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  // Si quelqu'un a inversé [lat, lon] pour l'Europe de l'Ouest (ex: [48.85, 2.35])
  if (lon > 35 && lat >= -10 && lat <= 20) {
    const tmp = lon;
    lon = lat;
    lat = tmp;
  }
  return [lon, lat];
}

/**
 * Pré-calcule les métriques géodésiques cumulées d'une polyligne [[lon, lat], ...].
 */
export function buildPolylineMetrics(rawWaypoints) {
  const cleaned = [];
  if (Array.isArray(rawWaypoints)) {
    for (let i = 0; i < rawWaypoints.length; i++) {
      const pair = sanitizeCoordPair(rawWaypoints[i]);
      if (!pair) continue;
      if (cleaned.length > 0) {
        const prev = cleaned[cleaned.length - 1];
        if (Math.abs(prev[0] - pair[0]) < 1e-7 && Math.abs(prev[1] - pair[1]) < 1e-7) {
          continue;
        }
      }
      cleaned.push(pair);
    }
  }

  if (cleaned.length === 0) {
    cleaned.push([2.373, 48.844], [4.86, 45.76]);
  } else if (cleaned.length === 1) {
    cleaned.push([cleaned[0][0] + 0.01, cleaned[0][1] + 0.01]);
  }

  const n = cleaned.length;
  const cumDistKm = new Float64Array(n);
  const segmentLengthsKm = new Float64Array(n - 1);
  const segmentBearings = new Float64Array(n - 1);

  cumDistKm[0] = 0;
  let total = 0;
  for (let i = 0; i < n - 1; i++) {
    const [lon1, lat1] = cleaned[i];
    const [lon2, lat2] = cleaned[i + 1];
    const dist = Math.max(1e-4, haversineDistanceKm(lon1, lat1, lon2, lat2));
    const brg = computeBearingDeg(lon1, lat1, lon2, lat2);
    segmentLengthsKm[i] = dist;
    segmentBearings[i] = brg;
    total += dist;
    cumDistKm[i + 1] = total;
  }

  return {
    waypoints: cleaned,
    cumDistKm,
    segmentLengthsKm,
    segmentBearings,
    totalLengthKm: Math.max(0.1, total),
  };
}

/**
 * Interpole une position [lon, lat] et un cap à une distance curviligne donnée sur des métriques pré-calculées.
 */
function interpolateAtDistanceKm(metrics, targetDistKm) {
  const { waypoints, cumDistKm, segmentLengthsKm, segmentBearings, totalLengthKm } = metrics;
  const n = waypoints.length;
  if (n === 1) {
    return {
      lon: waypoints[0][0],
      lat: waypoints[0][1],
      coordinates: [waypoints[0][0], waypoints[0][1]],
      position: [waypoints[0][0], waypoints[0][1]],
      bearing: 0,
      distanceKm: 0,
      totalLengthKm: 0.1,
      progress: 0,
      segmentIndex: 0,
    };
  }

  const clampedDist = Math.max(0, Math.min(totalLengthKm, Number(targetDistKm) || 0));
  if (clampedDist <= 0) {
    const [lon, lat] = waypoints[0];
    const bearing = Number(segmentBearings[0].toFixed(2));
    return {
      lon,
      lat,
      coordinates: [lon, lat],
      position: [lon, lat],
      bearing,
      distanceKm: 0,
      totalLengthKm,
      progress: 0,
      segmentIndex: 0,
    };
  }
  if (clampedDist >= totalLengthKm) {
    const [lon, lat] = waypoints[n - 1];
    const bearing = Number(segmentBearings[n - 2].toFixed(2));
    return {
      lon,
      lat,
      coordinates: [lon, lat],
      position: [lon, lat],
      bearing,
      distanceKm: totalLengthKm,
      totalLengthKm,
      progress: 1,
      segmentIndex: n - 2,
    };
  }

  // Recherche binaire dans cumDistKm
  let low = 0;
  let high = n - 2;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (cumDistKm[mid + 1] < clampedDist) {
      low = mid + 1;
    } else if (cumDistKm[mid] > clampedDist) {
      high = mid - 1;
    } else {
      low = mid;
      break;
    }
  }

  const segIdx = Math.max(0, Math.min(n - 2, low));
  const segLen = segmentLengthsKm[segIdx] || 1e-4;
  const localT = Math.max(0, Math.min(1, (clampedDist - cumDistKm[segIdx]) / segLen));
  const [lon1, lat1] = waypoints[segIdx];
  const [lon2, lat2] = waypoints[segIdx + 1];
  const lon = Number((lon1 + (lon2 - lon1) * localT).toFixed(6));
  const lat = Number((lat1 + (lat2 - lat1) * localT).toFixed(6));
  const bearing = Number(segmentBearings[segIdx].toFixed(2));

  return {
    lon,
    lat,
    coordinates: [lon, lat],
    position: [lon, lat],
    bearing,
    distanceKm: Number(clampedDist.toFixed(3)),
    totalLengthKm: Number(totalLengthKm.toFixed(3)),
    progress: Number((clampedDist / totalLengthKm).toFixed(5)),
    segmentIndex: segIdx,
  };
}

/**
 * Fonction publique d'interpolation le long d'une polyligne [[lon, lat], ...] pour progress dans [0..1].
 */
export function interpolateAlongPolyline(waypointsOrMetrics, progress = 0) {
  const metrics =
    waypointsOrMetrics && waypointsOrMetrics.cumDistKm
      ? waypointsOrMetrics
      : buildPolylineMetrics(waypointsOrMetrics);
  const p = Math.max(0, Math.min(1, Number(progress) || 0));
  return interpolateAtDistanceKm(metrics, p * metrics.totalLengthKm);
}

/**
 * Projette un arrêt [stopLon, stopLat] sur une polyligne en respectant une abscisse minimale minDistKm.
 */
function projectPointOnPolyline(stopLon, stopLat, metrics, minDistKm = 0) {
  const { waypoints, cumDistKm, segmentLengthsKm, totalLengthKm } = metrics;
  const n = waypoints.length;
  let bestDistSq = Infinity;
  let bestAlongKm = Math.max(0, Math.min(totalLengthKm, minDistKm));
  const cosLat = Math.cos(stopLat * DEG_TO_RAD);

  for (let i = 0; i < n - 1; i++) {
    const segEndKm = cumDistKm[i + 1];
    if (segEndKm + 1e-3 < minDistKm) continue;

    const [lon1, lat1] = waypoints[i];
    const [lon2, lat2] = waypoints[i + 1];
    const dx = (lon2 - lon1) * cosLat;
    const dy = lat2 - lat1;
    const lenSq = dx * dx + dy * dy;

    let t = 0;
    if (lenSq > 1e-12) {
      const px = (stopLon - lon1) * cosLat;
      const py = stopLat - lat1;
      t = Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq));
    }

    let candidateAlongKm = cumDistKm[i] + t * segmentLengthsKm[i];
    if (candidateAlongKm < minDistKm) {
      candidateAlongKm = minDistKm;
      t = Math.max(0, Math.min(1, (candidateAlongKm - cumDistKm[i]) / (segmentLengthsKm[i] || 1e-4)));
    }

    const projLon = lon1 + (lon2 - lon1) * t;
    const projLat = lat1 + (lat2 - lat1) * t;
    const ex = (stopLon - projLon) * cosLat;
    const ey = stopLat - projLat;
    const distSq = ex * ex + ey * ey;

    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestAlongKm = candidateAlongKm;
    }
  }

  return Math.max(minDistKm, Math.min(totalLengthKm, bestAlongKm));
}

/**
 * Cinématique réaliste trapézoïdale lissée (accélération en sortie de gare, croisière, freinage à l'approche).
 * Retourne { s: [0..1], vFactor: >= 0 }.
 */
function computeKinematics(u, segDurationMin) {
  const clampedU = Math.max(0, Math.min(1, u));
  if (clampedU <= 0) return { s: 0, vFactor: 0 };
  if (clampedU >= 1) return { s: 1, vFactor: 0 };

  const ramp = Math.max(0.06, Math.min(0.2, 2.4 / Math.max(4, segDurationMin)));
  const vCruise = 1 / (1 - ramp);

  let s;
  let vFactor;
  if (clampedU < ramp) {
    // Phase d'accélération quadratique lissée
    const ratio = clampedU / ramp;
    s = 0.5 * vCruise * ramp * ratio * ratio;
    vFactor = vCruise * ratio;
  } else if (clampedU <= 1 - ramp) {
    // Palier de vitesse de croisière
    s = 0.5 * vCruise * ramp + vCruise * (clampedU - ramp);
    vFactor = vCruise;
  } else {
    // Phase de freinage quadratique lissée
    const rem = 1 - clampedU;
    const ratio = rem / ramp;
    s = 1 - 0.5 * vCruise * ramp * ratio * ratio;
    vFactor = vCruise * ratio;
  }

  return {
    s: Math.max(0, Math.min(1, s)),
    vFactor: Math.max(0.18, vFactor),
  };
}

/**
 * Grille horaire de secours embarquée au cas où public/data/trains-schedule.json
 * n'est pas encore écrit sur le disque au moment du premier appel.
 */
function buildFallbackScheduleData() {
  const STATIONS = [
    { code: "FRPNO", name: "Paris Gare du Nord", city: "Paris", lat: 48.8809, lon: 2.3553, isHub: true },
    { code: "FRPLY", name: "Paris Gare de Lyon", city: "Paris", lat: 48.8443, lon: 2.3735, isHub: true },
    { code: "FRPMO", name: "Paris Montparnasse", city: "Paris", lat: 48.8412, lon: 2.3205, isHub: true },
    { code: "FRPES", name: "Paris Gare de l'Est", city: "Paris", lat: 48.8768, lon: 2.3593, isHub: true },
    { code: "FRPSL", name: "Paris Saint-Lazare", city: "Paris", lat: 48.8762, lon: 2.3253, isHub: true },
    { code: "FRPAZ", name: "Paris Austerlitz", city: "Paris", lat: 48.8422, lon: 2.3659, isHub: true },
    { code: "FRMLV", name: "Marne-la-Vallée Chessy", city: "Marne-la-Vallée", lat: 48.8698, lon: 2.7828, isHub: true },
    { code: "FRLPD", name: "Lyon Part-Dieu", city: "Lyon", lat: 45.7606, lon: 4.8594, isHub: true },
    { code: "FRMSC", name: "Marseille Saint-Charles", city: "Marseille", lat: 43.3028, lon: 5.3806, isHub: true },
    { code: "FRBSJ", name: "Bordeaux Saint-Jean", city: "Bordeaux", lat: 44.8258, lon: -0.5561, isHub: true },
    { code: "FRLLE", name: "Lille Europe", city: "Lille", lat: 50.6394, lon: 3.0752, isHub: true },
    { code: "FRLFL", name: "Lille Flandres", city: "Lille", lat: 50.6366, lon: 3.0699, isHub: true },
    { code: "FRSXB", name: "Strasbourg", city: "Strasbourg", lat: 48.585, lon: 7.7345, isHub: true },
    { code: "FRRNS", name: "Rennes", city: "Rennes", lat: 48.1033, lon: -1.6724, isHub: true },
    { code: "FRNTE", name: "Nantes", city: "Nantes", lat: 47.2173, lon: -1.5419, isHub: true },
    { code: "FRTLS", name: "Toulouse Matabiau", city: "Toulouse", lat: 43.6112, lon: 1.4536, isHub: true },
    { code: "FRNCE", name: "Nice-Ville", city: "Nice", lat: 43.7045, lon: 7.2619, isHub: true },
    { code: "FRMPL", name: "Montpellier Saint-Roch", city: "Montpellier", lat: 43.6047, lon: 3.8807, isHub: true },
    { code: "FRAVG", name: "Avignon TGV", city: "Avignon", lat: 43.9216, lon: 4.786, isHub: false },
    { code: "FRVLA", name: "Valence TGV", city: "Valence", lat: 44.9914, lon: 4.9786, isHub: false },
    { code: "FRSPDC", name: "Saint-Pierre-des-Corps", city: "Tours", lat: 47.3861, lon: 0.7236, isHub: false },
    { code: "FRPOC", name: "Poitiers", city: "Poitiers", lat: 46.5821, lon: 0.3335, isHub: false },
    { code: "FRANG", name: "Angoulême", city: "Angoulême", lat: 45.6534, lon: 0.1669, isHub: false },
    { code: "FRRHE", name: "Champagne-Ardenne TGV", city: "Reims", lat: 49.2147, lon: 3.9945, isHub: false },
    { code: "FRDJN", name: "Dijon-Ville", city: "Dijon", lat: 47.3234, lon: 5.0272, isHub: false },
    { code: "FRMLH", name: "Mulhouse-Ville", city: "Mulhouse", lat: 47.7425, lon: 7.3431, isHub: false },
    { code: "GBSPX", name: "London St Pancras", city: "Londres", lat: 51.5315, lon: -0.1261, isHub: true },
    { code: "BEBMI", name: "Bruxelles-Midi", city: "Bruxelles", lat: 50.8357, lon: 4.3365, isHub: true },
    { code: "CHGVA", name: "Genève Cornavin", city: "Genève", lat: 46.2102, lon: 6.1424, isHub: true },
    { code: "CHZRH", name: "Zürich HB", city: "Zurich", lat: 47.3779, lon: 8.5403, isHub: true },
    { code: "FRLMS", name: "Limoges Bénédictins", city: "Limoges", lat: 45.8362, lon: 1.2676, isHub: false },
    { code: "FRCFE", name: "Clermont-Ferrand", city: "Clermont-Ferrand", lat: 45.7789, lon: 3.1006, isHub: false },
    { code: "FRROU", name: "Rouen Rive-Droite", city: "Rouen", lat: 49.4488, lon: 1.0942, isHub: false },
    { code: "FRLEH", name: "Le Havre", city: "Le Havre", lat: 49.4926, lon: 0.1251, isHub: false },
    { code: "FRGNB", name: "Grenoble", city: "Grenoble", lat: 45.1915, lon: 5.7145, isHub: false },
  ];

  const stMap = new Map(STATIONS.map((s) => [s.code, s]));

  const CORRIDORS = [
    {
      axe: "LGV Sud-Est & Méditerranée",
      lineId: "lgv-sud-est",
      brand: "tgv_inoui",
      baseNumber: 6100,
      stops: ["FRPLY", "FRLPD", "FRVLA", "FRAVG", "FRMSC"],
      legMins: [116, 34, 32, 34],
      departures: [360, 410, 450, 495, 555, 615, 675, 735, 795, 855, 915, 975, 1035, 1095, 1155, 1215],
    },
    {
      axe: "LGV Sud-Est Direct Lyon",
      lineId: "lgv-sud-est",
      brand: "tgv_inoui",
      baseNumber: 6600,
      stops: ["FRPLY", "FRLPD"],
      legMins: [118],
      departures: [385, 445, 505, 565, 625, 685, 745, 805, 865, 925, 985, 1045, 1105, 1165, 1225],
    },
    {
      axe: "LGV Méditerranée Côte d'Azur",
      lineId: "lgv-mediterranee",
      brand: "tgv_inoui",
      baseNumber: 6170,
      stops: ["FRPLY", "FRLPD", "FRAVG", "FRMSC", "FRNCE"],
      legMins: [118, 64, 34, 145],
      departures: [435, 525, 645, 765, 885, 1005, 1085],
    },
    {
      axe: "LGV Sud-Europe-Atlantique",
      lineId: "lgv-atlantique",
      brand: "tgv_inoui",
      baseNumber: 8500,
      stops: ["FRPMO", "FRSPDC", "FRPOC", "FRANG", "FRBSJ"],
      legMins: [58, 32, 34, 35],
      departures: [370, 430, 470, 530, 590, 650, 710, 770, 830, 890, 950, 1010, 1070, 1130, 1190],
    },
    {
      axe: "LGV Atlantique — Occitanie",
      lineId: "lgv-atlantique",
      brand: "tgv_inoui",
      baseNumber: 8570,
      stops: ["FRPMO", "FRBSJ", "FRTLS"],
      legMins: [126, 124],
      departures: [420, 540, 660, 780, 900, 1020, 1110],
    },
    {
      axe: "LGV Bretagne-Pays de la Loire",
      lineId: "lgv-bretagne",
      brand: "tgv_inoui",
      baseNumber: 8600,
      stops: ["FRPMO", "FRRNS"],
      legMins: [88],
      departures: [390, 455, 515, 575, 635, 695, 755, 815, 875, 935, 995, 1055, 1115, 1175, 1235],
    },
    {
      axe: "LGV Atlantique — Nantes",
      lineId: "lgv-atlantique",
      brand: "tgv_inoui",
      baseNumber: 8800,
      stops: ["FRPMO", "FRNTE"],
      legMins: [122],
      departures: [400, 465, 545, 625, 705, 785, 865, 945, 1025, 1105, 1185],
    },
    {
      axe: "LGV Est Européenne",
      lineId: "lgv-est",
      brand: "tgv_inoui",
      baseNumber: 2400,
      stops: ["FRPES", "FRRHE", "FRSXB"],
      legMins: [42, 66],
      departures: [395, 455, 520, 600, 680, 760, 840, 920, 1000, 1080, 1140, 1210],
    },
    {
      axe: "LGV Nord",
      lineId: "lgv-nord",
      brand: "tgv_inoui",
      baseNumber: 7000,
      stops: ["FRPNO", "FRLFL"],
      legMins: [62],
      departures: [380, 440, 475, 520, 580, 640, 700, 760, 820, 880, 940, 1000, 1060, 1120, 1180, 1240],
    },
    {
      axe: "OUIGO Grande Vitesse Sud-Est",
      lineId: "lgv-sud-est",
      brand: "ouigo",
      baseNumber: 7800,
      stops: ["FRPLY", "FRLPD", "FRAVG", "FRMSC"],
      legMins: [118, 64, 34],
      departures: [375, 460, 560, 670, 775, 870, 970, 1075, 1160],
    },
    {
      axe: "OUIGO Interconnexion Nord-Sud",
      lineId: "lgv-interconnexion",
      brand: "ouigo",
      baseNumber: 7600,
      stops: ["FRLLE", "FRMLV", "FRLPD", "FRMPL"],
      legMins: [56, 114, 104],
      departures: [410, 530, 680, 800, 930, 1060],
    },
    {
      axe: "OUIGO Grande Vitesse Atlantique",
      lineId: "lgv-atlantique",
      brand: "ouigo",
      baseNumber: 7700,
      stops: ["FRPMO", "FRSPDC", "FRBSJ"],
      legMins: [60, 72],
      departures: [405, 510, 640, 750, 880, 1015, 1135],
    },
    {
      axe: "Eurostar Londres — Paris",
      lineId: "lgv-nord",
      brand: "eurostar",
      baseNumber: 9000,
      stops: ["FRPNO", "FRLLE", "GBSPX"],
      legMins: [58, 82],
      departures: [400, 465, 550, 630, 730, 810, 910, 990, 1090, 1165],
    },
    {
      axe: "Eurostar Paris — Bruxelles",
      lineId: "lgv-nord",
      brand: "eurostar",
      baseNumber: 9300,
      stops: ["FRPNO", "BEBMI"],
      legMins: [82],
      departures: [415, 490, 595, 715, 825, 945, 1065, 1150],
    },
    {
      axe: "TGV Lyria Paris — Genève",
      lineId: "lgv-sud-est",
      brand: "lyria",
      baseNumber: 9760,
      stops: ["FRPLY", "CHGVA"],
      legMins: [192],
      departures: [430, 555, 695, 815, 955, 1075],
    },
    {
      axe: "TGV Lyria Paris — Bâle — Zurich",
      lineId: "lgv-rhin-rhone",
      brand: "lyria",
      baseNumber: 9200,
      stops: ["FRPLY", "FRDJN", "FRMLH", "CHZRH"],
      legMins: [96, 66, 82],
      departures: [440, 615, 795, 975, 1105],
    },
    {
      axe: "Intercités POLT Paris — Limoges — Toulouse",
      lineId: "polt",
      brand: "intercites",
      baseNumber: 3600,
      stops: ["FRPAZ", "FRLMS", "FRTLS"],
      legMins: [195, 190],
      departures: [410, 560, 740, 890, 1050],
    },
    {
      axe: "Intercités Paris — Clermont-Ferrand",
      lineId: "paris-clermont",
      brand: "intercites",
      baseNumber: 5950,
      stops: ["FRPLY", "FRCFE"],
      legMins: [208],
      departures: [425, 595, 775, 955, 1095],
    },
    {
      axe: "Intercités Grand Sud Bordeaux — Toulouse — Marseille",
      lineId: "transversale-sud",
      brand: "intercites",
      baseNumber: 4650,
      stops: ["FRBSJ", "FRTLS", "FRMPL", "FRMSC"],
      legMins: [125, 135, 105],
      departures: [395, 540, 690, 820, 960, 1080],
    },
    {
      axe: "TER Auvergne-Rhône-Alpes Lyon — Grenoble",
      lineId: "ter-aura",
      brand: "ter",
      baseNumber: 17500,
      stops: ["FRLPD", "FRGNB"],
      legMins: [84],
      departures: [370, 430, 470, 520, 610, 730, 810, 870, 960, 1050, 1110, 1170, 1230],
    },
    {
      axe: "TER Normandie Krono+ Paris — Rouen — Le Havre",
      lineId: "ter-normandie",
      brand: "ter",
      baseNumber: 3100,
      stops: ["FRPSL", "FRROU", "FRLEH"],
      legMins: [76, 52],
      departures: [385, 450, 515, 620, 740, 820, 910, 1020, 1100, 1165],
    },
    {
      axe: "TER Grand Est Strasbourg — Mulhouse",
      lineId: "ter-grand-est",
      brand: "ter",
      baseNumber: 830100,
      stops: ["FRSXB", "FRMLH"],
      legMins: [54],
      departures: [390, 455, 495, 580, 690, 790, 850, 940, 1040, 1125, 1190],
    },
  ];

  const DELAY_REASONS = [
    "Régulation du trafic sur bifurcation LGV",
    "Attente d'une correspondance en gare de départ",
    "Signalisation temporaire sur voie principale",
    "Régulation horaire en approche de nœud ferroviaire",
    "Intervention technique ponctuelle sur une rame",
  ];

  const trains = [];
  let seq = 0;

  for (const corridor of CORRIDORS) {
    const brandMeta = BRAND_METADATA[corridor.brand];
    for (let dIdx = 0; dIdx < corridor.departures.length; dIdx++) {
      const depBase = corridor.departures[dIdx];
      // Crée l'aller (pair) et le retour (impair)
      for (let dir = 0; dir < 2; dir++) {
        seq += 1;
        const stopCodes = dir === 0 ? corridor.stops : [...corridor.stops].reverse();
        const legMins = dir === 0 ? corridor.legMins : [...corridor.legMins].reverse();
        const depMinutes = Math.min(1360, depBase + (dir === 1 ? 15 : 0));
        const trainNum = String(corridor.baseNumber + dIdx * 2 + dir);

        // ~15% de trains avec un retard réaliste (5 à 45 min)
        const hasDelay = seq % 7 === 0;
        const delayMinutes = hasDelay ? ((seq * 5) % 40) + 5 : 0;
        const delayReason = hasDelay ? DELAY_REASONS[seq % DELAY_REASONS.length] : null;

        const stops = [];
        const waypoints = [];
        let curMin = depMinutes;
        let cumKm = 0;

        for (let sIdx = 0; sIdx < stopCodes.length; sIdx++) {
          const st = stMap.get(stopCodes[sIdx]);
          if (sIdx > 0) {
            const prevSt = stMap.get(stopCodes[sIdx - 1]);
            // Génère des points intermédiaires lissés entre les deux gares
            const segSteps = 8;
            for (let step = 1; step < segSteps; step++) {
              const f = step / segSteps;
              const midLon = Number((prevSt.lon + (st.lon - prevSt.lon) * f).toFixed(5));
              const midLat = Number((prevSt.lat + (st.lat - prevSt.lat) * f).toFixed(5));
              waypoints.push([midLon, midLat]);
            }
            cumKm += haversineDistanceKm(prevSt.lon, prevSt.lat, st.lon, st.lat);
            curMin += legMins[sIdx - 1];
          }
          waypoints.push([st.lon, st.lat]);

          const arrMin = curMin;
          const dwell = sIdx === 0 || sIdx === stopCodes.length - 1 ? 0 : 3;
          const depMin = curMin + dwell;
          curMin = depMin;

          stops.push({
            name: st.name,
            code: st.code,
            lat: st.lat,
            lon: st.lon,
            arrMinutes: arrMin,
            depMinutes: depMin,
            arrTime: formatMinutesToHHMM(arrMin),
            depTime: formatMinutesToHHMM(depMin),
            platform: String(((seq + sIdx) % 12) + 1),
            distanceKm: Number(cumKm.toFixed(1)),
          });
        }

        const totalDistKm = Math.max(1, cumKm);
        for (const st of stops) {
          st.progress = Number((st.distanceKm / totalDistKm).toFixed(4));
        }

        const arrMinutes = stops[stops.length - 1].arrMinutes;
        const originSt = stops[0];
        const destSt = stops[stops.length - 1];

        trains.push({
          id: `${corridor.brand}-${trainNum}`,
          number: trainNum,
          trainNumber: trainNum,
          brand: corridor.brand,
          brandLabel: brandMeta.label,
          category: brandMeta.label,
          color: brandMeta.color,
          axe: corridor.axe,
          lineId: corridor.lineId,
          origin: originSt.name,
          originCode: originSt.code,
          destination: destSt.name,
          destinationCode: destSt.code,
          departureTime: formatMinutesToHHMM(depMinutes),
          arrivalTime: formatMinutesToHHMM(arrMinutes),
          departureMinutes: depMinutes,
          arrivalMinutes: arrMinutes,
          durationMinutes: arrMinutes - depMinutes,
          distanceKm: Number(totalDistKm.toFixed(1)),
          maxSpeedKmh: brandMeta.maxSpeedKmh,
          delayMinutes,
          delayReason,
          stops,
          waypoints,
        });
      }
    }
  }

  return {
    meta: {
      source: "fallback-internal-timetable",
      generatedAt: new Date().toISOString(),
      totalTrains: trains.length,
    },
    stations: STATIONS,
    trains,
  };
}

/**
 * Indexe les données brutes (scheduleData et cablesData optionnel) dans engineState.
 */
function indexScheduleData(rawSchedule, rawCables = null, isFallback = false) {
  engineState.cablesById.clear();
  if (rawCables) {
    const cableList = Array.isArray(rawCables)
      ? rawCables
      : Array.isArray(rawCables.cables)
        ? rawCables.cables
        : [];
    for (const c of cableList) {
      if (c && c.id) {
        engineState.cablesById.set(String(c.id), c);
      }
    }
  }

  const rawTrains = Array.isArray(rawSchedule)
    ? rawSchedule
    : Array.isArray(rawSchedule?.trains)
      ? rawSchedule.trains
      : Array.isArray(rawSchedule?.schedules)
        ? rawSchedule.schedules
        : [];

  const rawStations = Array.isArray(rawSchedule?.stations) ? rawSchedule.stations : [];

  engineState.meta = rawSchedule?.meta || {
    totalTrains: rawTrains.length,
    indexedAt: new Date().toISOString(),
  };

  engineState.stations = [];
  engineState.stationByCode.clear();
  engineState.trains = [];
  engineState.trainById.clear();
  engineState.trainByNumber.clear();

  const registerStation = (st) => {
    if (!st || !st.name) return;
    const code = String(st.code || st.id || normalizeText(st.name).toUpperCase().replace(/\s+/g, "_"));
    if (!engineState.stationByCode.has(code)) {
      const entry = {
        code,
        id: st.id || code,
        name: String(st.name),
        city: st.city || st.name,
        lat: Number(st.lat ?? st.latitude ?? 48.8566),
        lon: Number(st.lon ?? st.lng ?? st.longitude ?? 2.3522),
        isHub: Boolean(st.isHub ?? true),
        normName: normalizeText(st.name),
        normCity: normalizeText(st.city || st.name),
        normCode: normalizeText(code),
      };
      engineState.stationByCode.set(code, entry);
      engineState.stations.push(entry);
    }
  };

  for (const st of rawStations) {
    registerStation(st);
  }

  for (let idx = 0; idx < rawTrains.length; idx++) {
    const raw = rawTrains[idx];
    if (!raw) continue;

    const brand = normalizeBrand(raw.brand || raw.category || raw.service);
    const brandMeta = BRAND_METADATA[brand] || BRAND_METADATA.tgv_inoui;
    const number = String(raw.number || raw.trainNumber || raw.id || 6000 + idx);
    const id = String(raw.id || `${brand}-${number}`);

    const depMinutes =
      typeof raw.departureMinutes === "number" && Number.isFinite(raw.departureMinutes)
        ? raw.departureMinutes
        : parseTimeToMinutes(raw.departureTime || "08:00");

    let arrMinutes =
      typeof raw.arrivalMinutes === "number" && Number.isFinite(raw.arrivalMinutes)
        ? raw.arrivalMinutes
        : parseTimeToMinutes(raw.arrivalTime || formatMinutesToHHMM(depMinutes + (raw.durationMinutes || 120)));

    if (arrMinutes <= depMinutes) {
      arrMinutes += 1440;
    }

    const durationMinutes = Math.max(1, Number(raw.durationMinutes) || arrMinutes - depMinutes);
    const delayMinutes = Math.max(0, Number(raw.delayMinutes ?? raw.delay ?? 0) || 0);
    const delayReason =
      delayMinutes > 0
        ? raw.delayReason || raw.statusMessage || "Régulation du trafic ferroviaire"
        : null;

    // Normalisation des arrêts
    const inputStops = Array.isArray(raw.stops) && raw.stops.length >= 2 ? raw.stops : [];
    const normalizedStops = [];

    if (inputStops.length >= 2) {
      let prevMinuteCursor = depMinutes;
      for (let k = 0; k < inputStops.length; k++) {
        const s = inputStops[k];
        const coord = sanitizeCoordPair(s) || [2.3735, 48.8443];
        const defaultInterpMin =
          depMinutes + Math.round((k / (inputStops.length - 1)) * durationMinutes);

        let sArr =
          typeof s.arrMinutes === "number" && Number.isFinite(s.arrMinutes)
            ? s.arrMinutes
            : s.arrTime
              ? parseTimeToMinutes(s.arrTime)
              : defaultInterpMin;

        if (k === 0) sArr = depMinutes;
        if (sArr < prevMinuteCursor) sArr = prevMinuteCursor;

        let sDep =
          typeof s.depMinutes === "number" && Number.isFinite(s.depMinutes)
            ? s.depMinutes
            : s.depTime
              ? parseTimeToMinutes(s.depTime)
              : k === 0 || k === inputStops.length - 1
                ? sArr
                : sArr + 3;

        if (k === 0) sDep = depMinutes;
        if (k === inputStops.length - 1) {
          sArr = Math.max(sArr, arrMinutes);
          sDep = sArr;
        }
        if (sDep < sArr) sDep = sArr;
        prevMinuteCursor = sDep;

        const stopObj = {
          name: String(s.name || s.station || `Gare ${k + 1}`),
          code: String(s.code || s.stationCode || `ST_${k}`),
          lon: coord[0],
          lat: coord[1],
          arrMinutes: sArr,
          depMinutes: sDep,
          arrTime: s.arrTime || formatMinutesToHHMM(sArr),
          depTime: s.depTime || formatMinutesToHHMM(sDep),
          platform: String(s.platform || ((idx + k) % 12) + 1),
          progress: typeof s.progress === "number" ? s.progress : k / (inputStops.length - 1),
          distanceKm: typeof s.distanceKm === "number" ? s.distanceKm : 0,
          normName: normalizeText(s.name || s.station || ""),
          normCode: normalizeText(s.code || s.stationCode || ""),
        };
        normalizedStops.push(stopObj);
        registerStation(stopObj);
      }
    } else {
      const origName = String(raw.origin || "Paris Gare de Lyon");
      const destName = String(raw.destination || "Lyon Part-Dieu");
      const origStop = {
        name: origName,
        code: String(raw.originCode || "ORIG"),
        lon: 2.3735,
        lat: 48.8443,
        arrMinutes: depMinutes,
        depMinutes: depMinutes,
        arrTime: formatMinutesToHHMM(depMinutes),
        depTime: formatMinutesToHHMM(depMinutes),
        platform: "1",
        progress: 0,
        distanceKm: 0,
        normName: normalizeText(origName),
        normCode: normalizeText(raw.originCode || "ORIG"),
      };
      const destStop = {
        name: destName,
        code: String(raw.destinationCode || "DEST"),
        lon: 4.8594,
        lat: 45.7606,
        arrMinutes: arrMinutes,
        depMinutes: arrMinutes,
        arrTime: formatMinutesToHHMM(arrMinutes),
        depTime: formatMinutesToHHMM(arrMinutes),
        platform: "2",
        progress: 1,
        distanceKm: Number(raw.distanceKm) || 400,
        normName: normalizeText(destName),
        normCode: normalizeText(raw.destinationCode || "DEST"),
      };
      normalizedStops.push(origStop, destStop);
      registerStation(origStop);
      registerStation(destStop);
    }

    // Construction / validation de la polyligne waypoints
    let rawWaypoints = Array.isArray(raw.waypoints) && raw.waypoints.length >= 2 ? raw.waypoints : null;
    if (!rawWaypoints && raw.lineId && engineState.cablesById.has(String(raw.lineId))) {
      const cable = engineState.cablesById.get(String(raw.lineId));
      if (Array.isArray(cable.coordinates) && cable.coordinates.length >= 2) {
        rawWaypoints = Array.isArray(cable.coordinates[0][0])
          ? cable.coordinates.flat()
          : cable.coordinates;
      }
    }
    if (!rawWaypoints || rawWaypoints.length < 2) {
      rawWaypoints = normalizedStops.map((s) => [s.lon, s.lat]);
    }

    const metrics = buildPolylineMetrics(rawWaypoints);
    const totalLengthKm = metrics.totalLengthKm;

    // Projection curviligne monotone des arrêts sur la polyligne
    const stopDistKm = new Float64Array(normalizedStops.length);
    stopDistKm[0] = 0;
    stopDistKm[normalizedStops.length - 1] = totalLengthKm;

    for (let k = 1; k < normalizedStops.length - 1; k++) {
      const prevDist = stopDistKm[k - 1];
      const minAllowed = Math.min(totalLengthKm * 0.99, prevDist + 0.05);
      const projected = projectPointOnPolyline(
        normalizedStops[k].lon,
        normalizedStops[k].lat,
        metrics,
        minAllowed
      );
      const maxAllowed = totalLengthKm * (1 - (normalizedStops.length - 1 - k) * 0.005);
      stopDistKm[k] = Math.max(minAllowed, Math.min(maxAllowed, projected));
    }

    for (let k = 0; k < normalizedStops.length; k++) {
      normalizedStops[k].distanceKm = Number(stopDistKm[k].toFixed(2));
      normalizedStops[k].progress = Number((stopDistKm[k] / totalLengthKm).toFixed(4));
    }

    const finalArrivalMinutes = normalizedStops[normalizedStops.length - 1].arrMinutes;

    const indexedTrain = {
      id,
      number,
      trainNumber: number,
      brand,
      brandLabel: raw.brandLabel || brandMeta.label,
      category: raw.category || brandMeta.label,
      color: raw.color || brandMeta.color,
      axe: raw.axe || raw.corridor || "Réseau National",
      lineId: raw.lineId || null,
      origin: raw.origin || normalizedStops[0].name,
      originCode: raw.originCode || normalizedStops[0].code,
      destination: raw.destination || normalizedStops[normalizedStops.length - 1].name,
      destinationCode: raw.destinationCode || normalizedStops[normalizedStops.length - 1].code,
      departureTime: raw.departureTime || formatMinutesToHHMM(depMinutes),
      arrivalTime: raw.arrivalTime || formatMinutesToHHMM(finalArrivalMinutes),
      departureMinutes: depMinutes,
      arrivalMinutes: finalArrivalMinutes,
      durationMinutes: Math.max(1, finalArrivalMinutes - depMinutes),
      distanceKm: Number((Number(raw.distanceKm) || totalLengthKm).toFixed(1)),
      totalLengthKm: Number(totalLengthKm.toFixed(2)),
      maxSpeedKmh: Number(raw.maxSpeedKmh) || brandMeta.maxSpeedKmh,
      delayMinutes,
      delayReason,
      stops: normalizedStops,
      stopDistKm,
      waypoints: metrics.waypoints,
      metrics,
    };

    engineState.trains.push(indexedTrain);
    engineState.trainById.set(id.toLowerCase(), indexedTrain);
    engineState.trainByNumber.set(number.toLowerCase(), indexedTrain);
  }

  engineState.initialized = true;
  engineState.loadedFromFallback = Boolean(isFallback);
  return {
    meta: engineState.meta,
    totalTrains: engineState.trains.length,
    totalStations: engineState.stations.length,
    loadedFromFallback: engineState.loadedFromFallback,
  };
}

/**
 * Chargement synchrone de secours dans Node.js si un consommateur appelle
 * getActiveTrainsAt / getStationDeparturesAndArrivals / getGlobalTrainStats sans await initTrainEngine().
 */
function ensureSyncInitialized() {
  const isNode =
    typeof process !== "undefined" &&
    Boolean(process.versions && process.versions.node);

  // Si on était sur le fallback interne, vérifie si public/data/trains-schedule.json vient d'apparaître sur le disque
  if (engineState.initialized && !engineState.loadedFromFallback) {
    return;
  }

  if (isNode && typeof import.meta?.url === "string") {
    try {
      const BuiltinModule = process.getBuiltinModule
        ? process.getBuiltinModule("node:module")
        : null;
      let fsSync = process.getBuiltinModule ? process.getBuiltinModule("node:fs") : null;
      let pathMod = process.getBuiltinModule ? process.getBuiltinModule("node:path") : null;
      let urlMod = process.getBuiltinModule ? process.getBuiltinModule("node:url") : null;

      if ((!fsSync || !pathMod || !urlMod) && BuiltinModule?.createRequire) {
        const req = BuiltinModule.createRequire(import.meta.url);
        fsSync = fsSync || req("node:fs");
        pathMod = pathMod || req("node:path");
        urlMod = urlMod || req("node:url");
      }

      if (fsSync && pathMod && urlMod) {
        const currentDir = pathMod.dirname(urlMod.fileURLToPath(import.meta.url));
        const rootDir = pathMod.resolve(currentDir, "..");
        const schedulePath = pathMod.join(rootDir, "public", "data", "trains-schedule.json");
        const cablesPath = pathMod.join(rootDir, "public", "data", "cables.json");

        if (fsSync.existsSync(schedulePath)) {
          const stat = fsSync.statSync(schedulePath);
          if (stat.size > 10) {
            const rawSchedule = JSON.parse(fsSync.readFileSync(schedulePath, "utf8"));
            let rawCables = null;
            if (fsSync.existsSync(cablesPath)) {
              try {
                rawCables = JSON.parse(fsSync.readFileSync(cablesPath, "utf8"));
              } catch {
                rawCables = null;
              }
            }
            engineState.lastFileMtimeMs = stat.mtimeMs;
            indexScheduleData(rawSchedule, rawCables, false);
            return;
          }
        }
      }
    } catch {
      // Ignorer et utiliser le fallback embarqué
    }
  }

  if (!engineState.initialized) {
    indexScheduleData(buildFallbackScheduleData(), null, true);
  }
}

/**
 * Initialise le moteur de positionnement des trains (Navigateur via fetch ou Node.js via fs/promises).
 */
export async function initTrainEngine(options = {}) {
  const {
    scheduleUrl = "/data/trains-schedule.json",
    cablesUrl = "/data/cables.json",
    scheduleData = null,
    cablesData = null,
    forceReload = false,
  } = options || {};

  if (scheduleData) {
    return indexScheduleData(scheduleData, cablesData, false);
  }

  if (engineState.initialized && !engineState.loadedFromFallback && !forceReload) {
    return {
      meta: engineState.meta,
      totalTrains: engineState.trains.length,
      totalStations: engineState.stations.length,
      loadedFromFallback: false,
    };
  }

  const isBrowser = typeof window !== "undefined" && typeof window.document !== "undefined";

  if (isBrowser && typeof fetch === "function") {
    try {
      const [schedRes, cablesRes] = await Promise.all([
        fetch(scheduleUrl, { headers: { Accept: "application/json" } }),
        fetch(cablesUrl, { headers: { Accept: "application/json" } }).catch(() => null),
      ]);
      if (schedRes && schedRes.ok) {
        const parsedSchedule = await schedRes.json();
        const parsedCables = cablesRes && cablesRes.ok ? await cablesRes.json().catch(() => null) : null;
        return indexScheduleData(parsedSchedule, parsedCables, false);
      }
    } catch {
      // Fallback ci-dessous si hors-ligne ou en environnement hybride
    }
  }

  // Chargement Node.js via fs/promises
  try {
    const [fsp, pathMod, urlMod] = await Promise.all([
      import("node:fs/promises"),
      import("node:path"),
      import("node:url"),
    ]);
    const currentDir = pathMod.dirname(urlMod.fileURLToPath(import.meta.url));
    const rootDir = pathMod.resolve(currentDir, "..");

    const scheduleCandidates = [
      pathMod.join(rootDir, "public", "data", "trains-schedule.json"),
      pathMod.resolve(rootDir, scheduleUrl.replace(/^\/+/, "")),
      pathMod.join(rootDir, "public", scheduleUrl.replace(/^\/+/, "")),
    ];

    let loadedSchedule = null;
    for (const candidate of scheduleCandidates) {
      try {
        const raw = await fsp.readFile(candidate, "utf8");
        loadedSchedule = JSON.parse(raw);
        break;
      } catch {
        // Essayer le candidat suivant
      }
    }

    if (loadedSchedule) {
      let loadedCables = cablesData;
      if (!loadedCables) {
        try {
          const cablesPath = pathMod.join(rootDir, "public", "data", "cables.json");
          const rawCables = await fsp.readFile(cablesPath, "utf8");
          loadedCables = JSON.parse(rawCables);
        } catch {
          loadedCables = null;
        }
      }
      return indexScheduleData(loadedSchedule, loadedCables, false);
    }
  } catch {
    // Fallback interne si ni fetch ni fs/promises n'ont trouvé le fichier
  }

  return indexScheduleData(buildFallbackScheduleData(), cablesData, true);
}

/**
 * Calcule l'état instantané d'un train à l'instant t (minutes depuis minuit).
 * Retourne null si le train n'est pas actif à l'instant t.
 */
function computeSingleTrainStateAt(train, t) {
  const delay = train.delayMinutes || 0;
  const effOriginDep = train.departureMinutes + delay;
  const effTermArr = train.arrivalMinutes + delay;

  // Fenêtre d'activité : visible 2 min avant l'heure théorique de départ jusqu'à 2 min après l'arrivée effective
  if (t < train.departureMinutes - 2 || t > effTermArr + 2) {
    return null;
  }

  const stops = train.stops;
  const stopDistKm = train.stopDistKm;
  const n = stops.length;
  const totalLengthKm = train.totalLengthKm;

  let lon = stops[0].lon;
  let lat = stops[0].lat;
  let bearing = Number(train.metrics.segmentBearings[0]?.toFixed(2) || 0);
  let distanceTraveledKm = 0;
  let progress = 0;
  let segmentProgress = 0;
  let speedKmh = 0;
  let isAtStation = false;
  let status = delay > 0 ? "delayed" : "on_time";
  let previousStop = null;
  let nextStop = null;
  let currentStop = null;
  let activeStopIndex = 0;

  const firstStopEffDep = stops[0].depMinutes + delay;
  const lastStopEffArr = stops[n - 1].arrMinutes + delay;

  if (t <= firstStopEffDep) {
    // Cas A : À quai à la gare d'origine avant le départ effectif
    isAtStation = true;
    lon = stops[0].lon;
    lat = stops[0].lat;
    bearing = Number(train.metrics.segmentBearings[0]?.toFixed(2) || 0);
    distanceTraveledKm = 0;
    progress = 0;
    segmentProgress = 0;
    speedKmh = 0;
    status = delay > 0 ? "delayed" : "at_station";
    activeStopIndex = 0;

    const s0 = stops[0];
    const s1 = stops[1] || stops[0];
    const s1EffArr = (s1.arrMinutes || train.arrivalMinutes) + delay;

    currentStop = {
      ...s0,
      scheduledDepTime: s0.depTime,
      actualDepMinutes: firstStopEffDep,
      actualDepTime: formatMinutesToHHMM(firstStopEffDep),
      delayMinutes: delay,
    };
    previousStop = currentStop;
    nextStop = {
      ...s1,
      scheduledArrTime: s1.arrTime,
      estimatedArrMinutes: s1EffArr,
      estimatedArrTime: formatMinutesToHHMM(s1EffArr),
      remainingMinutes: Math.max(0, Math.round(s1EffArr - t)),
      etaMinutes: Math.max(0, Math.round(s1EffArr - t)),
      etaTime: formatMinutesToHHMM(s1EffArr),
      delayMinutes: delay,
    };
  } else if (t >= lastStopEffArr) {
    // Cas B : Arrivé au terminus
    isAtStation = true;
    const lastStop = stops[n - 1];
    const prevStopRaw = stops[n - 2] || lastStop;
    lon = lastStop.lon;
    lat = lastStop.lat;
    bearing = Number(train.metrics.segmentBearings[train.metrics.segmentBearings.length - 1]?.toFixed(2) || 0);
    distanceTraveledKm = totalLengthKm;
    progress = 1;
    segmentProgress = 1;
    speedKmh = 0;
    status = delay > 0 ? "delayed" : "at_station";
    activeStopIndex = n - 1;

    currentStop = {
      ...lastStop,
      scheduledArrTime: lastStop.arrTime,
      estimatedArrMinutes: lastStopEffArr,
      estimatedArrTime: formatMinutesToHHMM(lastStopEffArr),
      remainingMinutes: 0,
      etaMinutes: 0,
      etaTime: formatMinutesToHHMM(lastStopEffArr),
      delayMinutes: delay,
    };
    previousStop = {
      ...prevStopRaw,
      scheduledDepTime: prevStopRaw.depTime,
      actualDepMinutes: prevStopRaw.depMinutes + delay,
      actualDepTime: formatMinutesToHHMM(prevStopRaw.depMinutes + delay),
      delayMinutes: delay,
    };
    nextStop = currentStop;
  } else {
    // Recherche de l'arrêt ou du segment inter-gares courant
    let foundPhase = false;
    for (let k = 0; k < n - 1; k++) {
      const sCurr = stops[k];
      const sNext = stops[k + 1];
      const effArrCurr = k === 0 ? train.departureMinutes : sCurr.arrMinutes + delay;
      const effDepCurr = sCurr.depMinutes + delay;
      const effArrNext = sNext.arrMinutes + delay;

      if (t >= effArrCurr && t <= effDepCurr) {
        // Cas C : Arrêté dans la gare intermédiaire k
        isAtStation = true;
        distanceTraveledKm = stopDistKm[k];
        progress = Number((distanceTraveledKm / totalLengthKm).toFixed(5));
        segmentProgress = 0;
        speedKmh = 0;
        const ptInfo = interpolateAtDistanceKm(train.metrics, distanceTraveledKm);
        lon = sCurr.lon;
        lat = sCurr.lat;
        bearing = ptInfo.bearing;
        status = "at_station";
        activeStopIndex = k;

        currentStop = {
          ...sCurr,
          scheduledArrTime: sCurr.arrTime,
          scheduledDepTime: sCurr.depTime,
          actualDepMinutes: effDepCurr,
          actualDepTime: formatMinutesToHHMM(effDepCurr),
          delayMinutes: delay,
        };
        previousStop = currentStop;
        nextStop = {
          ...sNext,
          scheduledArrTime: sNext.arrTime,
          estimatedArrMinutes: effArrNext,
          estimatedArrTime: formatMinutesToHHMM(effArrNext),
          remainingMinutes: Math.max(1, Math.round(effArrNext - t)),
          etaMinutes: Math.max(1, Math.round(effArrNext - t)),
          etaTime: formatMinutesToHHMM(effArrNext),
          delayMinutes: delay,
        };
        foundPhase = true;
        break;
      }

      if (t > effDepCurr && t < effArrNext) {
        // Cas D : En circulation entre stops[k] et stops[k+1]
        isAtStation = false;
        const segDurationMin = Math.max(1, effArrNext - effDepCurr);
        const elapsedMin = t - effDepCurr;
        const u = Math.max(0, Math.min(1, elapsedMin / segDurationMin));
        const { s: kinS, vFactor } = computeKinematics(u, segDurationMin);

        const segStartKm = stopDistKm[k];
        const segEndKm = stopDistKm[k + 1];
        const segLengthKm = Math.max(0.5, segEndKm - segStartKm);

        distanceTraveledKm = segStartKm + kinS * segLengthKm;
        progress = Math.max(0, Math.min(1, distanceTraveledKm / totalLengthKm));
        segmentProgress = Number(kinS.toFixed(4));

        const avgSegSpeedKmh = (segLengthKm / segDurationMin) * 60;
        const isCruisePhase = u >= 0.16 && u <= 0.84 && segDurationMin >= 22;
        const targetPeakKmh = isCruisePhase
          ? Math.max(avgSegSpeedKmh * vFactor, (train.maxSpeedKmh || 300) * 0.96)
          : avgSegSpeedKmh * vFactor;
        speedKmh = Math.round(
          Math.min(train.maxSpeedKmh || 320, Math.max(30, targetPeakKmh))
        );

        const ptInfo = interpolateAtDistanceKm(train.metrics, distanceTraveledKm);
        lon = ptInfo.lon;
        lat = ptInfo.lat;
        bearing = ptInfo.bearing;
        status = delay > 0 ? "delayed" : "on_time";
        activeStopIndex = k;

        currentStop = null;
        previousStop = {
          ...sCurr,
          scheduledDepTime: sCurr.depTime,
          actualDepMinutes: effDepCurr,
          actualDepTime: formatMinutesToHHMM(effDepCurr),
          delayMinutes: delay,
        };
        nextStop = {
          ...sNext,
          scheduledArrTime: sNext.arrTime,
          estimatedArrMinutes: effArrNext,
          estimatedArrTime: formatMinutesToHHMM(effArrNext),
          remainingMinutes: Math.max(1, Math.round(effArrNext - t)),
          etaMinutes: Math.max(1, Math.round(effArrNext - t)),
          etaTime: formatMinutesToHHMM(effArrNext),
          delayMinutes: delay,
        };
        foundPhase = true;
        break;
      }
    }

    if (!foundPhase) {
      const ptInfo = interpolateAtDistanceKm(
        train.metrics,
        Math.max(0, Math.min(1, (t - firstStopEffDep) / Math.max(1, lastStopEffArr - firstStopEffDep))) * totalLengthKm
      );
      lon = ptInfo.lon;
      lat = ptInfo.lat;
      bearing = ptInfo.bearing;
      progress = ptInfo.progress;
      distanceTraveledKm = ptInfo.distanceKm;
      speedKmh = Math.round((train.maxSpeedKmh || 200) * 0.75);
      previousStop = stops[0];
      nextStop = stops[n - 1];
    }
  }

  const remainingDistanceKm = Math.max(0, Number((totalLengthKm - distanceTraveledKm).toFixed(1)));
  const remainingTotalMinutes = Math.max(0, Math.round(effTermArr - t));
  const effectiveDepartureTime = formatMinutesToHHMM(effOriginDep);
  const effectiveArrivalTime = formatMinutesToHHMM(effTermArr);

  let statusLabel = "À l'heure";
  if (delay > 0 && isAtStation && currentStop) {
    statusLabel = `À quai (${currentStop.name}) · Retard +${delay} min`;
  } else if (delay > 0) {
    statusLabel = `En retard (+${delay} min)`;
  } else if (isAtStation && currentStop) {
    statusLabel = `À quai — ${currentStop.name}`;
  }

  return {
    id: train.id,
    trainId: train.id,
    number: train.number,
    trainNumber: train.trainNumber,
    brand: train.brand,
    brandLabel: train.brandLabel,
    category: train.category,
    color: train.color,
    axe: train.axe,
    lineId: train.lineId,
    origin: train.origin,
    originCode: train.originCode,
    destination: train.destination,
    destinationCode: train.destinationCode,
    departureTime: train.departureTime,
    arrivalTime: train.arrivalTime,
    departureMinutes: train.departureMinutes,
    arrivalMinutes: train.arrivalMinutes,
    effectiveDepartureMinutes: effOriginDep,
    effectiveArrivalMinutes: effTermArr,
    effectiveDepartureTime,
    effectiveArrivalTime,
    durationMinutes: train.durationMinutes,
    distanceKm: train.distanceKm,
    distanceTraveledKm: Number(distanceTraveledKm.toFixed(1)),
    remainingDistanceKm,
    remainingTotalMinutes,
    maxSpeedKmh: train.maxSpeedKmh,
    lon,
    lat,
    lng: lon,
    longitude: lon,
    latitude: lat,
    coordinates: [lon, lat],
    position: [lon, lat],
    bearing,
    heading: bearing,
    speedKmh,
    speed: speedKmh,
    progress: Number(progress.toFixed(4)),
    segmentProgress: Number(segmentProgress.toFixed(4)),
    status,
    operationalStatus: delay > 0 ? "delayed" : "on_time",
    statusLabel,
    isDelayed: delay > 0,
    isAtStation,
    isMoving: speedKmh > 0,
    delayMinutes: delay,
    delay,
    delayReason: train.delayReason,
    previousStop,
    nextStop,
    currentStop,
    activeStopIndex,
    nextStopName: nextStop ? nextStop.name : train.destination,
    nextStopEta: nextStop ? nextStop.estimatedArrTime : effectiveArrivalTime,
    etaDestination: effectiveArrivalTime,
    stops: train.stops,
    waypoints: train.waypoints,
  };
}

/**
 * Vérifie si un train actif satisfait les critères de filtrage fournis.
 */
function matchesTrainFilter(trainState, filters) {
  if (!filters || filters === "all" || filters === "tous") return true;

  if (typeof filters === "string") {
    const fNorm = normalizeText(filters).replace(/\s+/g, "_");
    if (!fNorm || fNorm === "all" || fNorm === "tous") return true;
    if (
      fNorm === "delayed" ||
      fNorm === "retard" ||
      fNorm === "en_retard" ||
      fNorm === "trains_en_retard"
    ) {
      return trainState.delayMinutes > 0;
    }
    if (fNorm === "at_station" || fNorm === "a_quai") {
      return trainState.isAtStation;
    }
    if (fNorm === "on_time" || fNorm === "a_l_heure") {
      return trainState.delayMinutes === 0;
    }
    const targetBrand = normalizeBrand(fNorm);
    return trainState.brand === targetBrand;
  }

  if (typeof filters === "object") {
    if (filters.delayedOnly || filters.onlyDelayed) {
      if (trainState.delayMinutes <= 0) return false;
    }
    if (filters.status) {
      const st = normalizeText(filters.status).replace(/\s+/g, "_");
      if (st === "delayed" || st === "retard" || st === "trains_en_retard") {
        if (trainState.delayMinutes <= 0) return false;
      } else if (st === "at_station") {
        if (!trainState.isAtStation) return false;
      } else if (st === "on_time") {
        if (trainState.delayMinutes > 0) return false;
      }
    }
    if (filters.brand && filters.brand !== "all" && filters.brand !== "tous") {
      const bNorm = normalizeText(filters.brand).replace(/\s+/g, "_");
      if (bNorm === "delayed" || bNorm === "trains_en_retard" || bNorm === "retard") {
        if (trainState.delayMinutes <= 0) return false;
      } else if (trainState.brand !== normalizeBrand(filters.brand)) {
        return false;
      }
    }
    if (Array.isArray(filters.brands) && filters.brands.length > 0) {
      const allowed = new Set(filters.brands.map((b) => normalizeBrand(b)));
      if (!allowed.has(trainState.brand)) return false;
    }
    if (filters.category && filters.category !== "all") {
      if (trainState.brand !== normalizeBrand(filters.category)) return false;
    }
    if (filters.lineId && trainState.lineId !== filters.lineId) {
      return false;
    }
    if (filters.axe) {
      const axeNorm = normalizeText(filters.axe);
      if (!normalizeText(trainState.axe).includes(axeNorm)) return false;
    }
    const q = filters.search ?? filters.query;
    if (q && String(q).trim()) {
      const qNorm = normalizeText(q);
      const hay = normalizeText(
        `${trainState.number} ${trainState.brandLabel} ${trainState.origin} ${trainState.destination} ${trainState.axe} ${trainState.nextStopName}`
      );
      if (!hay.includes(qNorm)) return false;
    }
  }

  return true;
}

/**
 * Retourne la liste de tous les trains en circulation à l'instant `minutesFromMidnight`.
 */
export function getActiveTrainsAt(minutesFromMidnight, filters = {}) {
  ensureSyncInitialized();
  const t = parseTimeToMinutes(minutesFromMidnight);
  const results = [];

  for (let i = 0; i < engineState.trains.length; i++) {
    const state = computeSingleTrainStateAt(engineState.trains[i], t);
    if (!state) continue;
    if (!matchesTrainFilter(state, filters)) continue;
    results.push(state);
  }

  return results;
}

/**
 * Recherche une gare par son code, son identifiant ou son nom (exact ou partiel, insensible aux accents).
 */
export function findStation(stationNameOrCode) {
  ensureSyncInitialized();
  if (!stationNameOrCode) return engineState.stations[0] || null;

  const raw = String(stationNameOrCode).trim();
  if (engineState.stationByCode.has(raw)) {
    return engineState.stationByCode.get(raw);
  }
  const upper = raw.toUpperCase();
  if (engineState.stationByCode.has(upper)) {
    return engineState.stationByCode.get(upper);
  }

  const qNorm = normalizeText(raw);
  if (!qNorm) return engineState.stations[0] || null;

  // 1. Correspondance exacte sur code, nom ou ville
  for (const st of engineState.stations) {
    if (st.normCode === qNorm || st.normName === qNorm || st.normCity === qNorm) {
      return st;
    }
  }

  // 2. Correspondance par inclusion (nom contient qNorm ou qNorm contient nom)
  for (const st of engineState.stations) {
    if (st.normName.includes(qNorm) || qNorm.includes(st.normName) || st.normCity.includes(qNorm)) {
      return st;
    }
  }

  // 3. Correspondance par jetons (ex: "PARIS LYON" -> "paris" + "lyon" dans "Paris Gare de Lyon")
  const tokens = qNorm.split(" ").filter((tok) => tok.length >= 2 && tok !== "gare" && tok !== "de" && tok !== "st" && tok !== "saint");
  if (tokens.length > 0) {
    let bestSt = null;
    let bestScore = 0;
    for (const st of engineState.stations) {
      let score = 0;
      for (const tok of tokens) {
        if (st.normName.includes(tok) || st.normCode.includes(tok)) {
          score += 1;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestSt = st;
      }
    }
    if (bestSt && bestScore > 0) return bestSt;
  }

  return null;
}

/**
 * Retourne le tableau des prochains départs et prochaines arrivées d'une gare à l'instant `minutesFromMidnight`.
 */
export function getStationDeparturesAndArrivals(stationNameOrCode, minutesFromMidnight, options = {}) {
  ensureSyncInitialized();
  const t = parseTimeToMinutes(minutesFromMidnight);
  const limit = Number(options?.limit) > 0 ? Number(options.limit) : 20;
  const windowLookbackMin = Number.isFinite(options?.lookbackMinutes) ? options.lookbackMinutes : 15;
  const windowHorizonMin = Number.isFinite(options?.horizonMinutes) ? options.horizonMinutes : 360;

  const matchedStation = findStation(stationNameOrCode);
  const targetNormName = matchedStation ? matchedStation.normName : normalizeText(stationNameOrCode);
  const targetCode = matchedStation ? matchedStation.code : String(stationNameOrCode || "").toUpperCase();

  const allDepartures = [];
  const allArrivals = [];

  for (let i = 0; i < engineState.trains.length; i++) {
    const train = engineState.trains[i];
    const stops = train.stops;
    const delay = train.delayMinutes || 0;

    for (let k = 0; k < stops.length; k++) {
      const stop = stops[k];
      const isMatch =
        stop.code === targetCode ||
        stop.normName === targetNormName ||
        (targetNormName && (stop.normName.includes(targetNormName) || targetNormName.includes(stop.normName)));

      if (!isMatch) continue;

      const effArr = (k === 0 ? train.departureMinutes : stop.arrMinutes) + delay;
      const effDep = stop.depMinutes + delay;
      const isAtStationNow = t >= effArr - 1 && t <= effDep + 1;
      const entryStatus = delay > 0 ? "delayed" : isAtStationNow ? "at_station" : "on_time";

      // Départ si ce n'est pas le terminus
      if (k < stops.length - 1) {
        allDepartures.push({
          trainId: train.id,
          id: train.id,
          number: train.number,
          trainNumber: train.trainNumber,
          brand: train.brand,
          brandLabel: train.brandLabel,
          category: train.category,
          color: train.color,
          axe: train.axe,
          origin: train.origin,
          destination: train.destination,
          stationName: stop.name,
          stationCode: stop.code,
          scheduledMinutes: stop.depMinutes,
          estimatedMinutes: effDep,
          scheduledTime: stop.depTime,
          estimatedTime: formatMinutesToHHMM(effDep),
          departureTime: stop.depTime,
          delayMinutes: delay,
          delayReason: train.delayReason,
          platform: stop.platform,
          status: entryStatus,
          isDelayed: delay > 0,
          isAtStation: isAtStationNow,
          inMinutes: Math.round(effDep - t),
        });
      }

      // Arrivée si ce n'est pas la gare d'origine
      if (k > 0) {
        allArrivals.push({
          trainId: train.id,
          id: train.id,
          number: train.number,
          trainNumber: train.trainNumber,
          brand: train.brand,
          brandLabel: train.brandLabel,
          category: train.category,
          color: train.color,
          axe: train.axe,
          origin: train.origin,
          destination: train.destination,
          stationName: stop.name,
          stationCode: stop.code,
          scheduledMinutes: stop.arrMinutes,
          estimatedMinutes: effArr,
          scheduledTime: stop.arrTime,
          estimatedTime: formatMinutesToHHMM(effArr),
          arrivalTime: stop.arrTime,
          delayMinutes: delay,
          delayReason: train.delayReason,
          platform: stop.platform,
          status: entryStatus,
          isDelayed: delay > 0,
          isAtStation: isAtStationNow,
          inMinutes: Math.round(effArr - t),
        });
      }
      break;
    }
  }

  allDepartures.sort((a, b) => a.estimatedMinutes - b.estimatedMinutes);
  allArrivals.sort((a, b) => a.estimatedMinutes - b.estimatedMinutes);

  const filterUpcoming = (list) => {
    const inWindow = list.filter(
      (item) =>
        item.estimatedMinutes >= t - windowLookbackMin &&
        item.estimatedMinutes <= t + windowHorizonMin
    );
    if (inWindow.length > 0) return inWindow.slice(0, limit);
    const afterNow = list.filter((item) => item.estimatedMinutes >= t - windowLookbackMin);
    if (afterNow.length > 0) return afterNow.slice(0, limit);
    return list.slice(0, limit);
  };

  return {
    station: matchedStation || {
      code: targetCode || "UNKNOWN",
      name: String(stationNameOrCode || "Gare SNCF"),
      lat: 48.8443,
      lon: 2.3735,
    },
    minutesFromMidnight: t,
    timeLabel: formatMinutesToHHMM(t),
    departures: filterUpcoming(allDepartures),
    arrivals: filterUpcoming(allArrivals),
    totalDeparturesDay: allDepartures.length,
    totalArrivalsDay: allArrivals.length,
  };
}

/**
 * Calcule les statistiques globales temps réel des trains en circulation à `minutesFromMidnight`.
 */
export function getGlobalTrainStats(minutesFromMidnight, filters = {}) {
  ensureSyncInitialized();
  const t = parseTimeToMinutes(minutesFromMidnight);
  const activeTrains = getActiveTrainsAt(t, filters);

  const byBrand = {
    tgv_inoui: 0,
    ouigo: 0,
    eurostar: 0,
    lyria: 0,
    intercites: 0,
    ter: 0,
  };

  let inMotionCount = 0;
  let atStationCount = 0;
  let delayedCount = 0;
  let maxSpeedKmh = 0;
  let movingSpeedSum = 0;
  let delayMinutesSum = 0;

  for (let i = 0; i < activeTrains.length; i++) {
    const tr = activeTrains[i];
    if (byBrand[tr.brand] !== undefined) {
      byBrand[tr.brand] += 1;
    } else {
      byBrand.tgv_inoui += 1;
    }

    if (tr.speedKmh > 0) {
      inMotionCount += 1;
      movingSpeedSum += tr.speedKmh;
      if (tr.speedKmh > maxSpeedKmh) {
        maxSpeedKmh = tr.speedKmh;
      }
    }
    if (tr.isAtStation || tr.status === "at_station") {
      atStationCount += 1;
    }
    if (tr.delayMinutes > 0) {
      delayedCount += 1;
      delayMinutesSum += tr.delayMinutes;
    }
  }

  const totalActive = activeTrains.length;
  const onTimeCount = Math.max(0, totalActive - delayedCount);
  const punctualityPercent =
    totalActive > 0 ? Number(((onTimeCount / totalActive) * 100).toFixed(1)) : 100;
  const avgSpeedKmh =
    inMotionCount > 0 ? Math.round(movingSpeedSum / inMotionCount) : 0;
  const averageDelayMinutes =
    delayedCount > 0 ? Number((delayMinutesSum / delayedCount).toFixed(1)) : 0;

  return {
    minutesFromMidnight: t,
    timeLabel: formatMinutesToHHMM(t),
    totalActive,
    totalRunning: totalActive,
    activeTrains: totalActive,
    total: totalActive,
    inMotionCount,
    movingCount: inMotionCount,
    atStationCount,
    delayedCount,
    delayed: delayedCount,
    delayedTrains: delayedCount,
    onTimeCount,
    onTime: onTimeCount,
    punctualityPercent,
    punctualityRate: punctualityPercent,
    onTimePercent: punctualityPercent,
    maxSpeedKmh,
    maxSpeed: maxSpeedKmh,
    avgSpeedKmh,
    averageSpeedKmh: avgSpeedKmh,
    avgSpeed: avgSpeedKmh,
    averageDelayMinutes,
    totalDailyTrains: engineState.trains.length,
    byBrand,
    countsByBrand: byBrand,
    tgv_inoui: byBrand.tgv_inoui,
    ouigo: byBrand.ouigo,
    eurostar: byBrand.eurostar,
    lyria: byBrand.lyria,
    intercites: byBrand.intercites,
    ter: byBrand.ter,
  };
}

/**
 * Récupère un train par son identifiant ou son numéro (avec son état temps réel si minutesFromMidnight est fourni).
 */
export function getTrainById(idOrNumber, minutesFromMidnight = null) {
  ensureSyncInitialized();
  if (!idOrNumber) return null;
  const key = String(idOrNumber).trim().toLowerCase();
  const train =
    engineState.trainById.get(key) ||
    engineState.trainByNumber.get(key) ||
    engineState.trains.find(
      (tr) => tr.id.toLowerCase() === key || tr.number.toLowerCase() === key
    ) ||
    null;

  if (!train) return null;
  if (minutesFromMidnight !== null && minutesFromMidnight !== undefined) {
    const t = parseTimeToMinutes(minutesFromMidnight);
    const liveState = computeSingleTrainStateAt(train, t);
    if (liveState) return liveState;
  }
  return train;
}

/**
 * Retourne tous les trains indexés de la grille quotidienne.
 */
export function getAllTrains() {
  ensureSyncInitialized();
  return engineState.trains;
}

/**
 * Retourne la liste de toutes les gares indexées.
 */
export function getStations() {
  ensureSyncInitialized();
  return engineState.stations;
}

/**
 * Retourne le dictionnaire des métadonnées des 6 compagnies ferroviaires.
 */
export function getBrandMetadata() {
  return BRAND_METADATA;
}

export const TrainPositionEngine = Object.freeze({
  BRAND_METADATA,
  BRAND_KEYS,
  initTrainEngine,
  getActiveTrainsAt,
  getStationDeparturesAndArrivals,
  getGlobalTrainStats,
  getTrainById,
  getAllTrains,
  getStations,
  findStation,
  getBrandMetadata,
  normalizeBrand,
  formatMinutesToHHMM,
  parseTimeToMinutes,
  haversineDistanceKm,
  computeBearingDeg,
  buildPolylineMetrics,
  interpolateAlongPolyline,
});

if (typeof globalThis !== "undefined") {
  globalThis.TrainPositionEngine = TrainPositionEngine;
}
if (typeof window !== "undefined") {
  window.TrainPositionEngine = TrainPositionEngine;
}

export default TrainPositionEngine;
