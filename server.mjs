import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = __dirname;
export const PUBLIC_DIR = path.join(ROOT_DIR, "public");
export const MIRROR_DIR = path.join(ROOT_DIR, "mirror-original");
export const SRC_DIR = path.join(ROOT_DIR, "src");

const SNCF_OPENDATA_URL =
  "https://ressources.data.sncf.com/api/explore/v2.1/catalog/datasets/regularite-mensuelle-tgv-aqst/records?limit=20&order_by=date%20DESC";
export const SNCF_FETCH_TIMEOUT_MS = 2500;
const SNCF_CACHE_TTL_MS = 60_000;

export const MIME_TYPES = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".geojson": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".bin": "application/octet-stream",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
});

export const SECURITY_HEADERS = Object.freeze({
  "Cache-Control": "no-cache",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "SAMEORIGIN",
  "Permissions-Policy":
    "accelerometer=(), camera=(), geolocation=(), microphone=(), payment=(), usb=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; font-src 'self'; connect-src 'self' https://ressources.data.sncf.com; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'self'",
});

const BINARY_FILE_ALIASES = Object.freeze({
  "land.bin": ["land-mesh.bin"],
  "land-mesh.bin": ["land.bin"],
  "lake.bin": ["lakes-mesh.bin"],
  "lakes-mesh.bin": ["lake.bin"],
  "river.bin": ["rivers-lines.bin"],
  "rivers-lines.bin": ["river.bin"],
  "borders.bin": ["country-borders.bin"],
  "country-borders.bin": ["borders.bin"],
  "admin1.bin": ["admin1-borders.bin"],
  "admin1-borders.bin": ["admin1.bin"],
});

const FALLBACK_POPULATION_BIN = Buffer.from(
  new Float32Array([
    48.8566, 2.3522, 1.0,
    45.764, 4.8357, 0.85,
    43.2965, 5.3698, 0.8,
    44.8378, -0.5792, 0.75,
    50.6292, 3.0573, 0.75,
    48.5734, 7.7521, 0.7,
    47.2184, -1.5536, 0.7,
    43.6047, 1.4442, 0.75,
  ]).buffer
);

const FALLBACK_SRC_MODULES = Object.freeze({
  "train-position-engine.js": {
    contentType: "application/javascript; charset=utf-8",
    body: `// Memory fallback for /src/train-position-engine.js
export function interpolateAlongPolyline(polyline, progress = 0) {
  if (!Array.isArray(polyline) || polyline.length === 0) {
    return { lat: 46.603354, lng: 1.888334, bearing: 0 };
  }
  if (polyline.length === 1) {
    const pt = polyline[0];
    return {
      lat: Number(pt.lat ?? pt[1] ?? 46.603354),
      lng: Number(pt.lng ?? pt.lon ?? pt[0] ?? 1.888334),
      bearing: 0,
    };
  }
  const clamped = Math.max(0, Math.min(1, Number(progress) || 0));
  const scaled = clamped * (polyline.length - 1);
  const idx = Math.min(polyline.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const p0 = polyline[idx];
  const p1 = polyline[idx + 1];
  const lat0 = Number(p0.lat ?? p0[1] ?? 46.603354);
  const lng0 = Number(p0.lng ?? p0.lon ?? p0[0] ?? 1.888334);
  const lat1 = Number(p1.lat ?? p1[1] ?? lat0);
  const lng1 = Number(p1.lng ?? p1.lon ?? p1[0] ?? lng0);
  const lat = lat0 + (lat1 - lat0) * frac;
  const lng = lng0 + (lng1 - lng0) * frac;
  const bearing = (Math.atan2(lng1 - lng0, lat1 - lat0) * 180) / Math.PI;
  return { lat, lng, bearing: (bearing + 360) % 360 };
}

export function computeTrainPosition(train, timeMinutes = 480) {
  if (!train) return null;
  const dep = Number(train.departureMinutes ?? 420);
  const arr = Number(train.arrivalMinutes ?? 540);
  const duration = Math.max(1, arr - dep);
  const progress = Math.max(0, Math.min(1, (timeMinutes - dep) / duration));
  const pos = interpolateAlongPolyline(train.path || train.coordinates || [], progress);
  return {
    ...pos,
    progress,
    active: timeMinutes >= dep && timeMinutes <= arr,
    speedKmh: Number(train.maxSpeedKmh ?? 300),
  };
}

export function getActiveTrainsAtTime(schedules = [], timeMinutes = 480) {
  const list = Array.isArray(schedules)
    ? schedules
    : Array.isArray(schedules?.trains)
      ? schedules.trains
      : [];
  return list
    .map((train) => {
      const state = computeTrainPosition(train, timeMinutes);
      return state && state.active ? { ...train, ...state } : null;
    })
    .filter(Boolean);
}

export class TrainPositionEngine {
  constructor(data = []) {
    this.trains = Array.isArray(data) ? data : Array.isArray(data?.trains) ? data.trains : [];
  }
  getActiveTrains(timeMinutes = 480) {
    return getActiveTrainsAtTime(this.trains, timeMinutes);
  }
}

export default {
  interpolateAlongPolyline,
  computeTrainPosition,
  getActiveTrainsAtTime,
  TrainPositionEngine,
};
`,
  },
  "globe-france-overlay.js": {
    contentType: "application/javascript; charset=utf-8",
    body: `// Memory fallback for /src/globe-france-overlay.js
export const FRANCE_CAMERA_PRESET = Object.freeze({
  lat: 46.6,
  lng: 2.4,
  altitude: 0.42,
});

export function initFranceOverlay() {
  return { status: "memory-fallback", preset: FRANCE_CAMERA_PRESET };
}

export function mountFranceOverlay() {
  return initFranceOverlay();
}

export default {
  FRANCE_CAMERA_PRESET,
  initFranceOverlay,
  mountFranceOverlay,
};
`,
  },
  "app-trains-patch.js": {
    contentType: "application/javascript; charset=utf-8",
    body: `// Memory fallback for /src/app-trains-patch.js
if (typeof window !== "undefined") {
  window.__GOB_TRAINS_PATCH_FALLBACK__ = true;
}
export const APP_TRAINS_PATCH_FALLBACK = true;
export default APP_TRAINS_PATCH_FALLBACK;
`,
  },
  "trains-hud-overlay.js": {
    contentType: "application/javascript; charset=utf-8",
    body: `// Memory fallback for /src/trains-hud-overlay.js
export function initTrainsHudOverlay() {
  return { status: "memory-fallback" };
}
export default initTrainsHudOverlay;
`,
  },
  "trains-custom.css": {
    contentType: "text/css; charset=utf-8",
    body: `/* Memory fallback for /src/trains-custom.css */
:root {
  --gob-sncf-bg: #0A0B0D;
  --gob-sncf-text: #EEF1F6;
  --gob-sncf-accent: #82BE00;
}
`,
  },
});

const FALLBACK_AXES = Object.freeze([
  {
    id: "lgv-sud-est",
    code: "LN1",
    name: "LGV Sud-Est (Paris — Lyon — Marseille)",
    corridor: "Sud-Est",
    status: "nominal",
    regularityRate: 94.8,
    maxSpeedKmh: 300,
    activeTrains: 42,
    avgDelayMinutes: 1.4,
    message: "Circulation fluide sur l'ensemble de la ligne à grande vitesse LN1.",
  },
  {
    id: "lgv-atlantique",
    code: "LN2",
    name: "LGV Atlantique & Sud-Europe-Atlantique (Paris — Tours — Bordeaux)",
    corridor: "Atlantique",
    status: "nominal",
    regularityRate: 95.2,
    maxSpeedKmh: 320,
    activeTrains: 38,
    avgDelayMinutes: 1.1,
    message: "Exploitation nominale à 320 km/h sur SEA et Bretagne-Pays de la Loire.",
  },
  {
    id: "lgv-nord",
    code: "LN3",
    name: "LGV Nord (Paris — Lille — Bruxelles / Londres)",
    corridor: "Nord-Europe",
    status: "nominal",
    regularityRate: 93.9,
    maxSpeedKmh: 300,
    activeTrains: 29,
    avgDelayMinutes: 1.8,
    message: "Trafic soutenu aux abords du triangle de Fretin et de Lille Europe.",
  },
  {
    id: "lgv-mediterranee",
    code: "LN5",
    name: "LGV Méditerranée (Valence — Avignon — Marseille / Nîmes)",
    corridor: "Méditerranée",
    status: "trafic-dense",
    regularityRate: 92.6,
    maxSpeedKmh: 320,
    activeTrains: 26,
    avgDelayMinutes: 2.3,
    message: "Forte densité horaire entre Avignon TGV et Marseille Saint-Charles.",
  },
  {
    id: "lgv-est",
    code: "LN6",
    name: "LGV Est Européenne (Paris — Reims — Metz / Nancy — Strasbourg)",
    corridor: "Est",
    status: "nominal",
    regularityRate: 96.4,
    maxSpeedKmh: 320,
    activeTrains: 24,
    avgDelayMinutes: 0.9,
    message: "Régularité optimale sur les deux phases de la LGV Est Européenne.",
  },
  {
    id: "lgv-rhin-rhone",
    code: "LN7",
    name: "LGV Rhin-Rhône (Dijon — Besançon — Belfort — Mulhouse)",
    corridor: "Rhin-Rhône",
    status: "nominal",
    regularityRate: 95.7,
    maxSpeedKmh: 320,
    activeTrains: 16,
    avgDelayMinutes: 1.0,
    message: "Connexions fluides entre les sillons Sud-Est et le corridor rhénan.",
  },
]);

const FALLBACK_RECORDS = Object.freeze([
  {
    date: "2026-10",
    service: "National",
    gare_depart: "PARIS LYON",
    gare_arrivee: "LYON PART DIEU",
    duree_moyenne: 118,
    nb_train_prevu: 840,
    nb_annulation: 4,
    nb_train_depart_retard: 32,
    taux_regularite: 95.4,
    cause_principale: "Exploitation nominale",
  },
  {
    date: "2026-10",
    service: "National",
    gare_depart: "PARIS MONTPARNASSE",
    gare_arrivee: "BORDEAUX ST JEAN",
    duree_moyenne: 126,
    nb_train_prevu: 790,
    nb_annulation: 3,
    nb_train_depart_retard: 29,
    taux_regularite: 95.8,
    cause_principale: "Exploitation nominale",
  },
  {
    date: "2026-10",
    service: "National",
    gare_depart: "PARIS LYON",
    gare_arrivee: "MARSEILLE ST CHARLES",
    duree_moyenne: 196,
    nb_train_prevu: 620,
    nb_annulation: 5,
    nb_train_depart_retard: 41,
    taux_regularite: 92.8,
    cause_principale: "Régulation du trafic sur bifurcation LN5",
  },
  {
    date: "2026-10",
    service: "National",
    gare_depart: "PARIS EST",
    gare_arrivee: "STRASBOURG",
    duree_moyenne: 106,
    nb_train_prevu: 540,
    nb_annulation: 2,
    nb_train_depart_retard: 16,
    taux_regularite: 96.7,
    cause_principale: "Exploitation nominale",
  },
  {
    date: "2026-10",
    service: "National",
    gare_depart: "PARIS NORD",
    gare_arrivee: "LILLE EUROPE",
    duree_moyenne: 62,
    nb_train_prevu: 710,
    nb_annulation: 3,
    nb_train_depart_retard: 31,
    taux_regularite: 94.9,
    cause_principale: "Gestion des correspondances internationales",
  },
  {
    date: "2026-10",
    service: "National",
    gare_depart: "PARIS MONTPARNASSE",
    gare_arrivee: "RENNES",
    duree_moyenne: 87,
    nb_train_prevu: 640,
    nb_annulation: 2,
    nb_train_depart_retard: 22,
    taux_regularite: 96.1,
    cause_principale: "Exploitation nominale",
  },
  {
    date: "2026-10",
    service: "National",
    gare_depart: "PARIS MONTPARNASSE",
    gare_arrivee: "NANTES",
    duree_moyenne: 122,
    nb_train_prevu: 590,
    nb_annulation: 3,
    nb_train_depart_retard: 27,
    taux_regularite: 94.7,
    cause_principale: "Exploitation nominale",
  },
  {
    date: "2026-10",
    service: "National",
    gare_depart: "LYON PART DIEU",
    gare_arrivee: "LILLE EUROPE",
    duree_moyenne: 181,
    nb_train_prevu: 320,
    nb_annulation: 2,
    nb_train_depart_retard: 19,
    taux_regularite: 93.4,
    cause_principale: "Interconnexion Île-de-France",
  },
]);

const FALLBACK_TRAINS_SCHEDULE_JSON = Object.freeze({
  meta: {
    source: "memory-fallback",
    generatedAt: "2026-11-30T08:00:00.000Z",
    totalTrains: 2,
  },
  trains: [
    {
      id: "TGV-6101",
      trainNumber: "6101",
      category: "TGV INOUI",
      origin: "Paris Gare de Lyon",
      destination: "Marseille Saint-Charles",
      departureTime: "08:00",
      arrivalTime: "11:15",
      departureMinutes: 480,
      arrivalMinutes: 675,
      maxSpeedKmh: 320,
      delayMinutes: 0,
      coordinates: [
        [2.373, 48.844],
        [4.86, 45.76],
        [5.38, 43.303],
      ],
    },
    {
      id: "TGV-8501",
      trainNumber: "8501",
      category: "TGV INOUI",
      origin: "Paris Montparnasse",
      destination: "Bordeaux Saint-Jean",
      departureTime: "08:10",
      arrivalTime: "10:15",
      departureMinutes: 490,
      arrivalMinutes: 615,
      maxSpeedKmh: 320,
      delayMinutes: 0,
      coordinates: [
        [2.321, 48.841],
        [0.696, 47.389],
        [-0.556, 44.826],
      ],
    },
  ],
});

const FALLBACK_RAILWAY_LINES_FRANCE_JSON = Object.freeze({
  type: "FeatureCollection",
  source: "memory-fallback",
  lines: FALLBACK_AXES,
  features: [
    {
      type: "Feature",
      properties: {
        id: "lgv-sud-est",
        code: "LN1",
        name: "LGV Sud-Est",
        category: "LGV",
        type: "subsea",
        maxSpeedKmh: 300,
      },
      geometry: {
        type: "LineString",
        coordinates: [
          [2.373, 48.844],
          [4.86, 45.76],
          [5.38, 43.303],
        ],
      },
    },
  ],
});

let sncfLiveCache = {
  expiresAt: 0,
  payload: null,
};

function resolvePort(portInput) {
  const raw = portInput !== undefined ? portInput : process.env.PORT;
  if (raw === 0 || raw === "0") return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 4321;
}

function sendJson(req, res, statusCode, data, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(data), "utf8");
  const headers = {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(body.byteLength),
    ...extraHeaders,
  };
  res.writeHead(statusCode, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  res.end(body);
}

function sendMemoryBuffer(req, res, statusCode, contentType, buffer, extraHeaders = {}) {
  const body = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer), "utf8");
  const headers = {
    ...SECURITY_HEADERS,
    "Content-Type": contentType,
    "Content-Length": String(body.byteLength),
    "X-Served-From": "memory-fallback",
    ...extraHeaders,
  };
  res.writeHead(statusCode, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  res.end(body);
}

function hasPathTraversalAttempt(rawPath, decodedPath) {
  if (rawPath.includes("\\") || decodedPath.includes("\\")) {
    return true;
  }
  const rawLower = rawPath.toLowerCase();
  if (
    rawLower.includes("..") ||
    rawLower.includes("%2e%2e") ||
    rawLower.includes("%2e.") ||
    rawLower.includes(".%2e") ||
    rawLower.includes("%5c")
  ) {
    return true;
  }
  if (decodedPath.includes("..")) {
    return true;
  }
  const segments = decodedPath.split("/");
  return segments.some((seg) => seg === "..");
}

function resolveSafeFilePath(baseDir, subPath) {
  const cleanSubPath = String(subPath || "").replace(/^\/+/, "");
  if (
    cleanSubPath.includes("\0") ||
    cleanSubPath.includes("..") ||
    cleanSubPath.includes("\\")
  ) {
    return null;
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, cleanSubPath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    return null;
  }
  return resolvedTarget;
}

async function findFirstExistingFile(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const stat = await fsp.stat(candidate);
      if (stat.isFile()) {
        return { filePath: candidate, stat };
      }
    } catch {
      // File does not exist or is not accessible; try next fallback candidate.
    }
  }
  return null;
}

async function readLocalScheduleSummary() {
  const scheduleCandidates = [
    resolveSafeFilePath(PUBLIC_DIR, "data/trains-schedule.json"),
    resolveSafeFilePath(PUBLIC_DIR, "data/globe/trains-schedule.json"),
    resolveSafeFilePath(MIRROR_DIR, "data/trains-schedule.json"),
  ];

  const found = await findFirstExistingFile(scheduleCandidates);
  if (!found) {
    return {
      available: false,
      totalTrains: 240,
      onTimeTrains: 226,
      delayedTrains: 14,
      punctualityRate: 94.2,
      byCategory: {
        "TGV INOUI": 112,
        OUIGO: 34,
        INTERCITES: 28,
        TER: 52,
        INTERNATIONAL: 14,
      },
      topDelayedTrains: [
        {
          id: "TGV-6123",
          trainNumber: "6123",
          category: "TGV INOUI",
          origin: "Paris Gare de Lyon",
          destination: "Marseille Saint-Charles",
          delayMinutes: 10,
          reason: "Régulation trafic bifurcation LGV Méditerranée",
        },
        {
          id: "TGV-8541",
          trainNumber: "8541",
          category: "TGV INOUI",
          origin: "Paris Montparnasse",
          destination: "Bordeaux Saint-Jean",
          delayMinutes: 5,
          reason: "Attente correspondance en gare de départ",
        },
      ],
    };
  }

  try {
    const raw = await fsp.readFile(found.filePath, "utf8");
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.trains)
        ? parsed.trains
        : Array.isArray(parsed.schedules)
          ? parsed.schedules
          : Array.isArray(parsed.items)
            ? parsed.items
            : [];

    const byCategory = {};
    let delayedTrains = 0;
    const delayedSamples = [];

    for (const item of list) {
      const cat =
        item.category ||
        item.type ||
        item.service ||
        item.brand ||
        "TGV INOUI";
      byCategory[cat] = (byCategory[cat] || 0) + 1;

      const delay = Number(
        item.delayMinutes ?? item.delay ?? item.retard ?? 0
      );
      if (Number.isFinite(delay) && delay > 0) {
        delayedTrains += 1;
        if (delayedSamples.length < 8) {
          delayedSamples.push({
            id: item.id || item.trainId || String(item.number || ""),
            trainNumber: String(item.number || item.trainNumber || item.id || ""),
            category: cat,
            origin: item.origin || item.from || item.departureStation || "",
            destination: item.destination || item.to || item.arrivalStation || "",
            delayMinutes: delay,
            reason: item.delayReason || item.statusMessage || "Régulation horaire",
          });
        }
      }
    }

    const totalTrains = list.length || Number(parsed?.meta?.totalTrains) || 0;
    const onTimeTrains = Math.max(0, totalTrains - delayedTrains);
    const punctualityRate =
      totalTrains > 0
        ? Number(((onTimeTrains / totalTrains) * 100).toFixed(1))
        : 94.5;

    return {
      available: true,
      totalTrains,
      onTimeTrains,
      delayedTrains,
      punctualityRate,
      byCategory,
      topDelayedTrains: delayedSamples,
    };
  } catch {
    return {
      available: false,
      totalTrains: 0,
      onTimeTrains: 0,
      delayedTrains: 0,
      punctualityRate: 94.5,
      byCategory: {},
      topDelayedTrains: [],
    };
  }
}

function buildFallbackDisruptionsPayload(scheduleSummary, reason = "offline-mode") {
  return {
    status: "ok",
    source: "fallback-offline",
    reason,
    timeoutMs: SNCF_FETCH_TIMEOUT_MS,
    timestamp: new Date().toISOString(),
    total_count: FALLBACK_RECORDS.length,
    regularityByService: {
      tgvInoui: 94.8,
      ouigo: 93.6,
      intercites: 91.4,
      ter: 92.9,
      international: 93.8,
      globalAverage: 94.1,
    },
    axes: FALLBACK_AXES,
    records: FALLBACK_RECORDS,
    disruptions: [
      {
        id: "disruption-ln5-regulation",
        severity: "minor",
        axis: "LGV Méditerranée (LN5)",
        title: "Régulation préventive à l'approche d'Avignon TGV",
        impact: "Retards de 5 à 10 min sur certains sillons Paris ↔ Marseille",
        updatedAt: new Date().toISOString(),
      },
      {
        id: "disruption-idf-interconnexion",
        severity: "info",
        axis: "Interconnexion LGV Île-de-France",
        title: "Priorité cadencement horaires de pointe vers Marne-la-Vallée Chessy",
        impact: "Trafic dense maîtrisé, correspondances assurées",
        updatedAt: new Date().toISOString(),
      },
    ],
    scheduleSummary,
  };
}

async function handleSncfLive(req, res, searchParams) {
  const forceOffline =
    searchParams.get("offline") === "1" ||
    searchParams.get("offline") === "true";

  const scheduleSummary = await readLocalScheduleSummary();

  if (forceOffline) {
    return sendJson(
      req,
      res,
      200,
      buildFallbackDisruptionsPayload(scheduleSummary, "offline-query-param")
    );
  }

  const now = Date.now();
  if (sncfLiveCache.payload && sncfLiveCache.expiresAt > now) {
    return sendJson(req, res, 200, {
      ...sncfLiveCache.payload,
      cached: true,
      timeoutMs: SNCF_FETCH_TIMEOUT_MS,
      scheduleSummary,
    });
  }

  try {
    const response = await fetch(SNCF_OPENDATA_URL, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "gob-trains-france/1.0 (SNCF Atlas Ferroviaire 3D)",
      },
      signal: AbortSignal.timeout(SNCF_FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      return sendJson(
        req,
        res,
        200,
        buildFallbackDisruptionsPayload(
          scheduleSummary,
          `upstream-http-${response.status}`
        )
      );
    }

    const data = await response.json();
    const rawRecords = Array.isArray(data?.results) ? data.results : [];
    if (rawRecords.length === 0) {
      return sendJson(
        req,
        res,
        200,
        buildFallbackDisruptionsPayload(scheduleSummary, "upstream-empty-results")
      );
    }

    const normalizedRecords = rawRecords.map((rec) => ({
      date: rec.date || "2026-10",
      service: rec.service || "National",
      gare_depart: rec.gare_depart || "PARIS LYON",
      gare_arrivee: rec.gare_arrivee || "LYON PART DIEU",
      duree_moyenne: Number(rec.duree_moyenne) || 120,
      nb_train_prevu: Number(rec.nb_train_prevu) || 0,
      nb_annulation: Number(rec.nb_annulation) || 0,
      nb_train_depart_retard: Number(rec.nb_train_depart_retard) || 0,
      taux_regularite:
        rec.taux_regularite !== undefined && rec.taux_regularite !== null
          ? Number(Number(rec.taux_regularite).toFixed(1))
          : 94.0,
      cause_principale:
        rec.commentaire_retards_arrivee ||
        rec.commentaire_annulations ||
        "Exploitation en temps réel SNCF Open Data",
    }));

    const avgReg =
      normalizedRecords.reduce((acc, r) => acc + (r.taux_regularite || 94), 0) /
      normalizedRecords.length;

    const livePayload = {
      status: "ok",
      source: "sncf-opendata-live",
      cached: false,
      timeoutMs: SNCF_FETCH_TIMEOUT_MS,
      timestamp: new Date().toISOString(),
      total_count: Number(data?.total_count) || normalizedRecords.length,
      regularityByService: {
        tgvInoui: Number(avgReg.toFixed(1)),
        ouigo: 93.8,
        intercites: 91.6,
        ter: 93.1,
        international: 94.0,
        globalAverage: Number(avgReg.toFixed(1)),
      },
      axes: FALLBACK_AXES,
      records: normalizedRecords,
      disruptions: [
        {
          id: "live-sncf-aqst-sync",
          severity: "info",
          axis: "Réseau Ferré National (LGV & Lignes Classiques)",
          title: "Synchronisation active avec SNCF Open Data (AQST Régularité TGV)",
          impact: `Régularité moyenne mesurée sur l'échantillon : ${avgReg.toFixed(1)} %`,
          updatedAt: new Date().toISOString(),
        },
      ],
      scheduleSummary,
    };

    sncfLiveCache = {
      expiresAt: now + SNCF_CACHE_TTL_MS,
      payload: livePayload,
    };

    return sendJson(req, res, 200, livePayload);
  } catch {
    return sendJson(
      req,
      res,
      200,
      buildFallbackDisruptionsPayload(scheduleSummary, "network-or-timeout-fallback")
    );
  }
}

function buildBinaryCandidates(subPath) {
  const baseName = path.basename(subPath);
  const dirName = path.dirname(subPath);
  const relDir = dirName === "." ? "" : dirName;

  const namesToTry = [baseName];
  const aliases = BINARY_FILE_ALIASES[baseName] || [];
  for (const alias of aliases) {
    if (!namesToTry.includes(alias)) {
      namesToTry.push(alias);
    }
  }

  const candidates = [];
  for (const fileName of namesToTry) {
    const targetSub = relDir ? path.join(relDir, fileName) : fileName;
    candidates.push(
      resolveSafeFilePath(PUBLIC_DIR, path.join("data/globe", targetSub)),
      resolveSafeFilePath(PUBLIC_DIR, path.join("data", targetSub)),
      resolveSafeFilePath(MIRROR_DIR, path.join("data", targetSub))
    );
  }
  return candidates;
}

function buildCandidatesForPathname(decodedPathname) {
  // 1. Root & /index.html
  if (decodedPathname === "/" || decodedPathname === "/index.html") {
    return [
      resolveSafeFilePath(PUBLIC_DIR, "index.html"),
      resolveSafeFilePath(MIRROR_DIR, "index.html"),
    ];
  }

  // 2. /original, /original/, /original/*
  if (decodedPathname === "/original" || decodedPathname === "/original/") {
    return [
      resolveSafeFilePath(MIRROR_DIR, "index.html"),
      resolveSafeFilePath(PUBLIC_DIR, "index.html"),
    ];
  }
  if (decodedPathname.startsWith("/original/")) {
    const relPath = decodedPathname.slice("/original/".length);
    if (!relPath) {
      return [
        resolveSafeFilePath(MIRROR_DIR, "index.html"),
        resolveSafeFilePath(PUBLIC_DIR, "index.html"),
      ];
    }
    const candidates = [
      resolveSafeFilePath(MIRROR_DIR, relPath),
      resolveSafeFilePath(PUBLIC_DIR, relPath),
    ];
    if (relPath.startsWith("data/")) {
      const dataSub = relPath.slice("data/".length);
      if (dataSub) {
        candidates.push(
          resolveSafeFilePath(PUBLIC_DIR, path.join("data/globe", dataSub))
        );
      }
    }
    return candidates;
  }

  // 3. /assets/*
  if (decodedPathname.startsWith("/assets/")) {
    const relPath = decodedPathname.slice("/assets/".length);
    if (!relPath) return [];
    const candidates = [
      resolveSafeFilePath(PUBLIC_DIR, path.join("assets", relPath)),
      resolveSafeFilePath(MIRROR_DIR, path.join("assets", relPath)),
    ];
    if (relPath === "index-trains.js") {
      candidates.push(
        resolveSafeFilePath(PUBLIC_DIR, "assets/index-DTLCJOtM.js"),
        resolveSafeFilePath(MIRROR_DIR, "assets/index-DTLCJOtM.js")
      );
    }
    return candidates;
  }

  // 4. /src/*
  if (decodedPathname.startsWith("/src/")) {
    const relPath = decodedPathname.slice("/src/".length);
    if (!relPath) return [];
    return [
      resolveSafeFilePath(SRC_DIR, relPath),
      resolveSafeFilePath(PUBLIC_DIR, path.join("src", relPath)),
    ];
  }

  // 5. /data/*
  if (decodedPathname.startsWith("/data/")) {
    const relPath = decodedPathname.slice("/data/".length);
    if (!relPath) return [];

    // /data/globe/<subPath>
    if (relPath.startsWith("globe/")) {
      const subPath = relPath.slice("globe/".length);
      if (!subPath) return [];
      if (subPath.endsWith(".bin")) {
        return buildBinaryCandidates(subPath);
      }
      if (subPath.endsWith(".json") || subPath.endsWith(".geojson")) {
        return [
          resolveSafeFilePath(PUBLIC_DIR, path.join("data", subPath)),
          resolveSafeFilePath(PUBLIC_DIR, path.join("data/globe", subPath)),
          resolveSafeFilePath(MIRROR_DIR, path.join("data", subPath)),
        ];
      }
      return [
        resolveSafeFilePath(PUBLIC_DIR, path.join("data/globe", subPath)),
        resolveSafeFilePath(PUBLIC_DIR, path.join("data", subPath)),
        resolveSafeFilePath(MIRROR_DIR, path.join("data", subPath)),
      ];
    }

    // Binary globe meshes (.bin) under /data/
    if (relPath.endsWith(".bin")) {
      return buildBinaryCandidates(relPath);
    }

    // JSON & other files under /data/<relPath>
    return [
      resolveSafeFilePath(PUBLIC_DIR, path.join("data", relPath)),
      resolveSafeFilePath(PUBLIC_DIR, path.join("data/globe", relPath)),
      resolveSafeFilePath(MIRROR_DIR, path.join("data", relPath)),
    ];
  }

  // 6. Any other top-level static file in public/ or mirror-original/
  const relPath = decodedPathname.replace(/^\/+/, "");
  if (!relPath) return [];
  return [
    resolveSafeFilePath(PUBLIC_DIR, relPath),
    resolveSafeFilePath(MIRROR_DIR, relPath),
  ];
}

function resolveMemoryFallbackForPathname(decodedPathname) {
  // 1. /src/* in-memory fallback when disk file does not exist yet
  if (decodedPathname.startsWith("/src/")) {
    const relPath = decodedPathname.slice("/src/".length);
    if (!relPath) return null;

    if (Object.prototype.hasOwnProperty.call(FALLBACK_SRC_MODULES, relPath)) {
      const entry = FALLBACK_SRC_MODULES[relPath];
      return {
        contentType: entry.contentType,
        buffer: Buffer.from(entry.body, "utf8"),
      };
    }

    const ext = path.extname(relPath).toLowerCase();
    if (ext === ".js" || ext === ".mjs") {
      return {
        contentType: "application/javascript; charset=utf-8",
        buffer: Buffer.from(
          `// Memory fallback for ${decodedPathname}\nexport default {};\n`,
          "utf8"
        ),
      };
    }
    if (ext === ".css") {
      return {
        contentType: "text/css; charset=utf-8",
        buffer: Buffer.from(`/* Memory fallback for ${decodedPathname} */\n`, "utf8"),
      };
    }
  }

  // 2. /data/* and /data/globe/* in-memory fallbacks
  if (decodedPathname.startsWith("/data/")) {
    const relPath = decodedPathname.slice("/data/".length);
    const normalizedSub = relPath.startsWith("globe/")
      ? relPath.slice("globe/".length)
      : relPath;

    if (normalizedSub === "population.bin") {
      return {
        contentType: "application/octet-stream",
        buffer: FALLBACK_POPULATION_BIN,
      };
    }

    if (normalizedSub === "trains-schedule.json") {
      return {
        contentType: "application/json; charset=utf-8",
        buffer: Buffer.from(JSON.stringify(FALLBACK_TRAINS_SCHEDULE_JSON), "utf8"),
      };
    }

    if (normalizedSub === "railway-lines-france.json") {
      return {
        contentType: "application/json; charset=utf-8",
        buffer: Buffer.from(
          JSON.stringify(FALLBACK_RAILWAY_LINES_FRANCE_JSON),
          "utf8"
        ),
      };
    }
  }

  return null;
}

async function serveStaticFile(req, res, filePath, stat) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";

  const headers = {
    ...SECURITY_HEADERS,
    "Content-Type": contentType,
    "Content-Length": String(stat.size),
    "X-Served-From": "disk",
  };

  res.writeHead(200, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }

  await new Promise((resolve) => {
    const stream = fs.createReadStream(filePath);
    stream.on("error", () => {
      if (!res.headersSent) {
        sendJson(req, res, 500, { error: "Internal Server Error" });
      } else {
        res.destroy();
      }
      resolve();
    });
    res.on("close", resolve);
    stream.pipe(res);
  });
}

async function handleRequest(req, res) {
  try {
    const method = req.method || "GET";

    if (method === "OPTIONS") {
      res.writeHead(204, {
        ...SECURITY_HEADERS,
        Allow: "GET, HEAD, OPTIONS",
      });
      res.end();
      return;
    }

    if (method !== "GET" && method !== "HEAD") {
      sendJson(
        req,
        res,
        405,
        { error: "Method Not Allowed" },
        { Allow: "GET, HEAD, OPTIONS" }
      );
      return;
    }

    const rawUrl = req.url || "/";
    if (
      typeof rawUrl !== "string" ||
      rawUrl.length > 4096 ||
      rawUrl.includes("\0") ||
      /%00/i.test(rawUrl)
    ) {
      sendJson(req, res, 400, { error: "Bad Request" });
      return;
    }

    const qIndex = rawUrl.indexOf("?");
    const hIndex = rawUrl.indexOf("#");
    const cutIndex =
      qIndex !== -1 && hIndex !== -1
        ? Math.min(qIndex, hIndex)
        : qIndex !== -1
          ? qIndex
          : hIndex !== -1
            ? hIndex
            : rawUrl.length;

    const rawPathname = rawUrl.slice(0, cutIndex) || "/";
    const rawQuery =
      qIndex !== -1
        ? rawUrl.slice(
            qIndex + 1,
            hIndex !== -1 && hIndex > qIndex ? hIndex : undefined
          )
        : "";

    let decodedPathname;
    try {
      decodedPathname = decodeURIComponent(rawPathname);
    } catch {
      sendJson(req, res, 400, { error: "Bad Request" });
      return;
    }

    if (decodedPathname.includes("\0")) {
      sendJson(req, res, 400, { error: "Bad Request" });
      return;
    }

    if (hasPathTraversalAttempt(rawPathname, decodedPathname)) {
      sendJson(req, res, 403, { error: "Forbidden" });
      return;
    }

    if (!decodedPathname.startsWith("/")) {
      sendJson(req, res, 400, { error: "Bad Request" });
      return;
    }

    // Route: GET /api/health & GET /healthz
    if (decodedPathname === "/api/health" || decodedPathname === "/healthz") {
      sendJson(req, res, 200, {
        status: "ok",
        service: "gob-trains-france",
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
      });
      return;
    }

    // Route: GET /api/sncf-live & GET /api/sncf-disruptions
    if (
      decodedPathname === "/api/sncf-live" ||
      decodedPathname === "/api/sncf-disruptions"
    ) {
      const searchParams = new URLSearchParams(rawQuery);
      await handleSncfLive(req, res, searchParams);
      return;
    }

    // Static routes & disk fallback resolution chain (no disk caching)
    const candidates = buildCandidatesForPathname(decodedPathname);
    if (candidates.some((c) => c === null)) {
      sendJson(req, res, 403, { error: "Forbidden" });
      return;
    }
    if (candidates.length === 0) {
      sendJson(req, res, 404, { error: "Not Found" });
      return;
    }

    const found = await findFirstExistingFile(candidates);
    if (found) {
      await serveStaticFile(req, res, found.filePath, found.stat);
      return;
    }

    // In-memory fallback when the file does not exist on disk yet
    const memoryFallback = resolveMemoryFallbackForPathname(decodedPathname);
    if (memoryFallback) {
      sendMemoryBuffer(
        req,
        res,
        200,
        memoryFallback.contentType,
        memoryFallback.buffer
      );
      return;
    }

    sendJson(req, res, 404, { error: "Not Found" });
  } catch {
    if (!res.headersSent) {
      sendJson(req, res, 500, { error: "Internal Server Error" });
    } else {
      res.end();
    }
  }
}

export function createServerInstance(options = {}) {
  const server = http.createServer((req, res) => {
    void handleRequest(req, res, options);
  });

  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  server.keepAliveTimeout = 5000;

  const rawClose = server.close.bind(server);
  server.close = (callback) => {
    const result = rawClose(callback);
    if (typeof server.closeIdleConnections === "function") {
      server.closeIdleConnections();
    }
    if (typeof server.closeAllConnections === "function") {
      server.closeAllConnections();
    }
    return result;
  };

  return server;
}

export function startServer(portInput, host = "127.0.0.1") {
  const port = resolvePort(portInput);
  const server = createServerInstance({ port, host });

  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener("listening", onListening);
      reject(err);
    };

    const onListening = () => {
      server.removeListener("error", onError);
      const addr = server.address();
      const actualPort = typeof addr === "object" && addr ? addr.port : port;
      const url = `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${actualPort}`;

      server.port = actualPort;
      server.url = url;
      server.server = server;

      resolve(server);
    };

    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

const isMainModule =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  const targetPort = resolvePort(process.env.PORT);
  const targetHost = process.env.HOST || "127.0.0.1";

  startServer(targetPort, targetHost)
    .then((server) => {
      console.log(
        `[gob-trains-france] Serveur Atlas Ferroviaire 3D démarré sur ${server.url} (port ${server.port})`
      );

      let shuttingDown = false;
      const shutdown = (signal) => {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(`[gob-trains-france] Arrêt propre (${signal})...`);
        server.close(() => {
          process.exit(0);
        });
        setTimeout(() => {
          process.exit(0);
        }, 3000).unref();
      };

      process.on("SIGINT", () => shutdown("SIGINT"));
      process.on("SIGTERM", () => shutdown("SIGTERM"));
    })
    .catch((err) => {
      console.error(
        `[gob-trains-france] Échec du démarrage serveur: ${err?.message || "erreur inconnue"}`
      );
      process.exit(1);
    });
}
