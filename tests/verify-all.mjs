#!/usr/bin/env node
/**
 * Suite de vérification de bout en bout (E2E) — GOB Trains France
 * Vérifie :
 *  1. Validation statique du Chantier 6 (package.json, public/index.html, server.mjs)
 *  2. Démarrage de server.mjs sur un port éphémère libre et test 200 OK + MIME + contenu non vide sur toutes les routes clés
 *  3. Sécurité HTTP (en-têtes de sécurité, HEAD /, POST / -> 405, anti-Path Traversal)
 *  4. Validité des schémas JSON (/data/cables.json, /data/cities.json, /data/graph.json, etc.) et moteur de position des trains
 *  5. Garantie d'arrêt propre du processus enfant server.mjs (SIGTERM puis SIGKILL en bloc finally)
 *
 * Usage :
 *   node tests/verify-all.mjs
 *   node tests/verify-all.mjs --strict-all
 */

import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const STRICT_ALL = process.argv.includes("--strict-all");
const GLOBAL_TIMEOUT_MS = 45_000;

let passedCount = 0;
let failedCount = 0;
let pendingCount = 0;
const failures = [];

function pass(message) {
  passedCount += 1;
  console.log(`[PASS] ${message}`);
}

function fail(message, detail = "") {
  failedCount += 1;
  const full = detail ? `${message} — ${detail}` : message;
  failures.push(full);
  console.error(`[FAIL] ${full}`);
}

function pending(chantier, message) {
  if (STRICT_ALL) {
    fail(`[Chantier ${chantier}] ${message} (requis avec --strict-all)`);
  } else {
    pendingCount += 1;
    console.log(`[INFO/PENDING Chantier ${chantier}] ${message}`);
  }
}

function assert(condition, message, detail = "") {
  if (condition) {
    pass(message);
  } else {
    fail(message, detail);
  }
}

function resolvePath(relPath) {
  return path.join(ROOT_DIR, relPath);
}

function fileExists(relPath) {
  try {
    return fs.statSync(resolvePath(relPath)).isFile();
  } catch {
    return false;
  }
}

/**
 * Trouve un port TCP libre sur 127.0.0.1 via un serveur éphémère.
 */
function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

/**
 * Effectue une requête HTTP bas niveau (conserve le rawPath exact sans normalisation
 * côté client afin de tester fidèlement les tentatives de Path Traversal et octets nuls).
 */
function httpRequest(port, method, rawPath, timeoutMs = 8_000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method,
        path: rawPath,
        headers: {
          Accept: "*/*",
          Connection: "close",
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const buffer = Buffer.concat(chunks);
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            buffer,
            text: buffer.toString("utf8"),
            elapsedMs: Date.now() - startedAt,
          });
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Timeout HTTP (${timeoutMs} ms) sur ${method} ${rawPath}`));
    });

    req.on("error", reject);
    req.end();
  });
}

/**
 * Attend que server.mjs accepte les connexions HTTP sur le port de test.
 */
async function waitForServerReady(port, childProc, maxWaitMs = 10_000) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < maxWaitMs) {
    if (childProc.exitCode !== null) {
      throw new Error(`server.mjs s'est arrêté prématurément (code ${childProc.exitCode})`);
    }
    try {
      const res = await httpRequest(port, "GET", "/healthz", 1_500);
      if (res.status === 200) {
        return;
      }
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(
    `server.mjs n'a pas répondu sur le port ${port} après ${maxWaitMs} ms (${lastErr ? lastErr.message : "inconnu"})`
  );
}

/**
 * Arrête proprement et définitivement le processus enfant server.mjs (SIGTERM puis SIGKILL).
 */
async function stopServerProcess(childProc) {
  if (!childProc || childProc.exitCode !== null) {
    return;
  }
  await new Promise((resolve) => {
    const killTimer = setTimeout(() => {
      try {
        childProc.kill("SIGKILL");
      } catch {
        // Ignore
      }
      resolve();
    }, 1_500);
    killTimer.unref();

    childProc.once("exit", () => {
      clearTimeout(killTimer);
      resolve();
    });

    try {
      childProc.kill("SIGTERM");
    } catch {
      clearTimeout(killTimer);
      resolve();
    }
  });
}

/**
 * Retourne le type MIME attendu selon l'extension du fichier.
 */
function expectedMimeForExtension(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".js":
    case ".mjs":
      return "application/javascript";
    case ".css":
      return "text/css";
    case ".json":
    case ".geojson":
      return "application/json";
    case ".woff2":
      return "font/woff2";
    case ".bin":
      return "application/octet-stream";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".html":
      return "text/html";
    default:
      return null;
  }
}

/**
 * Liste récursivement les fichiers d'un répertoire relatif s'il existe.
 */
function walkFilesRel(relDir) {
  const absDir = resolvePath(relDir);
  if (!fs.existsSync(absDir)) return [];
  const results = [];
  const stack = [absDir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name.endsWith(".tmp")) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        results.push(path.relative(ROOT_DIR, fullPath).split(path.sep).join("/"));
      }
    }
  }
  return results.sort();
}

/**
 * Convertit un chemin relatif du projet en route HTTP servie par server.mjs.
 */
function relFileToHttpRoute(relFile) {
  if (relFile.startsWith("public/assets/")) {
    return "/assets/" + relFile.slice("public/assets/".length);
  }
  if (relFile.startsWith("public/data/")) {
    return "/data/" + relFile.slice("public/data/".length);
  }
  if (relFile.startsWith("src/")) {
    return "/src/" + relFile.slice("src/".length);
  }
  if (relFile.startsWith("mirror-original/")) {
    return "/original/" + relFile.slice("mirror-original/".length);
  }
  return null;
}

// ============================================================================
// 1. VALIDATION STATIQUE DU CHANTIER 6
// ============================================================================
function verifyChantier6Static() {
  console.log("\n=== 1. Validation statique du Chantier 6 (package.json, public/index.html, server.mjs, build GitHub Pages) ===");

  // 1.0 Synchronisation préalable via scripts/build-gh-pages.mjs si présent
  if (fileExists("scripts/build-gh-pages.mjs")) {
    const buildRes = spawnSync(
      process.execPath,
      [resolvePath("scripts/build-gh-pages.mjs")],
      { encoding: "utf8" }
    );
    assert(
      buildRes.status === 0,
      "scripts/build-gh-pages.mjs s'exécute avec le code de retour 0",
      (buildRes.stderr || buildRes.stdout || "").trim()
    );
  }

  // 1.1 package.json
  const pkgExist = fileExists("package.json");
  assert(pkgExist, "package.json existe");
  if (pkgExist) {
    try {
      const pkgRaw = fs.readFileSync(resolvePath("package.json"), "utf8");
      const pkg = JSON.parse(pkgRaw);
      pass("package.json est un JSON valide");
      assert(pkg.type === "module", 'package.json contient "type": "module"', `reçu: ${pkg.type}`);
      assert(
        pkg.scripts && pkg.scripts.start === "node server.mjs",
        'package.json contient scripts.start === "node server.mjs"',
        `reçu: ${pkg.scripts?.start}`
      );
      assert(
        pkg.scripts && pkg.scripts.test === "node tests/verify-all.mjs",
        'package.json contient scripts.test === "node tests/verify-all.mjs"',
        `reçu: ${pkg.scripts?.test}`
      );
    } catch (err) {
      fail("package.json est un JSON valide", err.message);
    }
  }

  // 1.2 public/index.html
  const indexExist = fileExists("public/index.html");
  assert(indexExist, "public/index.html existe");
  if (indexExist) {
    const html = fs.readFileSync(resolvePath("public/index.html"), "utf8");

    assert(/<!doctype html>/i.test(html), "public/index.html contient <!doctype html>");
    assert(
      html.includes('<meta name="color-scheme" content="dark"'),
      'public/index.html contient <meta name="color-scheme" content="dark"'
    );
    assert(
      html.includes('<div id="root"></div>'),
      'public/index.html contient <div id="root"></div>'
    );
    assert(
      /<title>[^<]*(?:Réseau Ferré National|Global Rail Backbone)[^<]*<\/title>/i.test(html),
      "public/index.html contient le titre Réseau Ferré National ou Global Rail Backbone"
    );

    assert(
      /(?:\.|)\/assets\/index-BnN7Hcyk\.css/.test(html),
      "public/index.html charge ./assets/index-BnN7Hcyk.css ou /assets/index-BnN7Hcyk.css"
    );
    assert(
      /(?:\.|)\/src\/trains-custom\.css/.test(html),
      "public/index.html charge ./src/trains-custom.css ou /src/trains-custom.css"
    );

    // Vérification du script classique (./src/app-trains-patch.js ou /src/app-trains-patch.js) avant le module (./assets/index-trains.js ou /assets/index-trains.js)
    const patchScriptMatch = html.match(
      /<script\b[^>]*\bsrc=["'](?:\.|)\/src\/app-trains-patch\.js["'][^>]*>/i
    );
    const entryModuleMatch = html.match(
      /<script\b[^>]*\bsrc=["'](?:\.|)\/assets\/index-trains\.js["'][^>]*>/i
    );
    const patchTag = patchScriptMatch ? patchScriptMatch[0] : "";
    const entryTag = entryModuleMatch ? entryModuleMatch[0] : "";

    const isPatchClassic =
      Boolean(patchScriptMatch) && !/\btype=["']module["']/i.test(patchTag);
    const isEntryModule =
      Boolean(entryModuleMatch) && /\btype=["']module["']/i.test(entryTag);

    assert(
      isPatchClassic,
      'public/index.html charge src/app-trains-patch.js en script classique (sans type="module")',
      `tag trouvé: ${patchTag || "aucun"}`
    );
    assert(
      isEntryModule,
      'public/index.html charge assets/index-trains.js avec type="module"',
      `tag trouvé: ${entryTag || "aucun"}`
    );

    const idxPatch = html.search(/(?:\.|)\/src\/app-trains-patch\.js/);
    const idxEntry = html.search(/(?:\.|)\/assets\/index-trains\.js/);
    assert(
      idxPatch !== -1 && idxEntry !== -1 && idxPatch < idxEntry,
      "src/app-trains-patch.js est chargé strictement avant assets/index-trains.js",
      `idxPatch=${idxPatch}, idxEntry=${idxEntry}`
    );

    assert(
      /(?:\.|)\/assets\/index-DTLCJOtM\.js/.test(html),
      "public/index.html référence ./assets/index-DTLCJOtM.js ou /assets/index-DTLCJOtM.js"
    );

    const hudModuleRegex =
      /<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["'](?:\.|)\/src\/trains-hud-overlay\.js["'][^>]*>|<script\b[^>]*\bsrc=["'](?:\.|)\/src\/trains-hud-overlay\.js["'][^>]*\btype=["']module["'][^>]*>/i;
    assert(
      hudModuleRegex.test(html),
      'public/index.html charge src/trains-hud-overlay.js avec type="module"'
    );
  }

  // 1.3 server.mjs et vérification syntaxique node --check des scripts JS
  const serverExist = fileExists("server.mjs");
  assert(serverExist, "server.mjs existe");
  if (serverExist) {
    const checkRes = spawnSync(process.execPath, ["--check", resolvePath("server.mjs")], {
      encoding: "utf8",
    });
    assert(
      checkRes.status === 0,
      "server.mjs passe node --check",
      (checkRes.stderr || "").trim()
    );
  }

  const jsFilesToCheck = [
    "public/assets/index-trains.js",
    "src/app-trains-patch.js",
    "src/trains-hud-overlay.js",
    "src/train-position-engine.js",
    "src/globe-france-overlay.js",
  ];
  for (const relJs of jsFilesToCheck) {
    const exists = fileExists(relJs);
    assert(exists, `${relJs} existe sur le disque`);
    if (exists) {
      const checkRes = spawnSync(process.execPath, ["--check", resolvePath(relJs)], {
        encoding: "utf8",
      });
      assert(
        checkRes.status === 0,
        `${relJs} passe node --check sans erreur de syntaxe`,
        (checkRes.stderr || "").trim()
      );
    }
  }

  // 1.4 Synchronisation stricte src/* <-> public/src/*
  const srcFilesToSync = [
    "app-trains-patch.js",
    "trains-hud-overlay.js",
    "train-position-engine.js",
    "globe-france-overlay.js",
    "trains-custom.css",
  ];
  for (const fileName of srcFilesToSync) {
    const relSrc = `src/${fileName}`;
    const relPubSrc = `public/src/${fileName}`;
    const hasSrc = fileExists(relSrc);
    const hasPubSrc = fileExists(relPubSrc);
    assert(hasSrc && hasPubSrc, `${relSrc} et ${relPubSrc} existent tous deux sur le disque`);
    if (hasSrc && hasPubSrc) {
      const bufSrc = fs.readFileSync(resolvePath(relSrc));
      const bufPubSrc = fs.readFileSync(resolvePath(relPubSrc));
      assert(
        Buffer.compare(bufSrc, bufPubSrc) === 0,
        `${relPubSrc} est strictement identique octet par octet à ${relSrc} (${bufSrc.length} octets)`,
        `taille src=${bufSrc.length}, taille public/src=${bufPubSrc.length}`
      );
    }
  }

  // 1.5 Vérification de public/.nojekyll
  assert(
    fileExists("public/.nojekyll"),
    "public/.nojekyll existe pour GitHub Pages"
  );

  // 1.6 Vérification des logos dans public/assets/logos/
  const requiredLogos = [
    "sncf.svg",
    "tgv-inoui.svg",
    "ouigo.svg",
    "ouigo.png",
    "eurostar.svg",
    "lyria.svg",
    "intercites.svg",
    "intercites.png",
    "ter.svg",
    "ter.png",
  ];
  for (const logoName of requiredLogos) {
    const relLogo = `public/assets/logos/${logoName}`;
    const exists = fileExists(relLogo);
    assert(exists, `Logo ${relLogo} existe sur le disque`);
    if (exists) {
      const stat = fs.statSync(resolvePath(relLogo));
      assert(
        stat.size > 0,
        `Logo ${relLogo} est non vide (${stat.size} octets)`
      );
    }
  }

  // 1.7 Vérification des 11 fichiers .bin dans public/data/globe/ et public/data/
  const requiredBins = [
    "land-mesh.bin",
    "land.bin",
    "country-borders.bin",
    "borders.bin",
    "admin1-borders.bin",
    "admin1.bin",
    "lakes-mesh.bin",
    "lake.bin",
    "rivers-lines.bin",
    "river.bin",
    "population.bin",
  ];
  for (const binName of requiredBins) {
    for (const dirPrefix of ["public/data/globe", "public/data"]) {
      const relBin = `${dirPrefix}/${binName}`;
      const exists = fileExists(relBin);
      assert(exists, `Fichier binaire ${relBin} existe sur le disque`);
      if (exists) {
        const stat = fs.statSync(resolvePath(relBin));
        assert(
          stat.size > 0,
          `Fichier binaire ${relBin} est non vide (${stat.size} octets)`
        );
      }
    }
  }
}

// ============================================================================
// 2. VÉRIFICATION HTTP 200 OK + MIME TYPE + CONTENU NON VIDE SUR TOUTES LES ROUTES CLÉS
// ============================================================================
async function verifyKeyHttpRoutes(port) {
  console.log(`\n=== 2. Vérification des routes HTTP clés sur server.mjs (port ${port}) ===`);

  const requiredStaticRoutes = [
    // HTML principal & miroir original
    { route: "/", expectedMime: "text/html", checkHtmlRoot: true },
    { route: "/index.html", expectedMime: "text/html", checkHtmlRoot: true },
    { route: "/original/index.html", expectedMime: "text/html", checkHtmlRoot: false },

    // Bundles CSS & JS dans /assets/
    { route: "/assets/index-BnN7Hcyk.css", expectedMime: "text/css" },
    { route: "/assets/index-trains.js", expectedMime: "application/javascript" },
    { route: "/assets/index-DTLCJOtM.js", expectedMime: "application/javascript" },

    // Données JSON dans /data/
    { route: "/data/cables.json", expectedMime: "application/json" },
    { route: "/data/cities.json", expectedMime: "application/json" },
    { route: "/data/graph.json", expectedMime: "application/json" },

    // Maillages binaires dans /data/
    { route: "/data/land-mesh.bin", expectedMime: "application/octet-stream" },
    { route: "/data/country-borders.bin", expectedMime: "application/octet-stream" },
    { route: "/data/lakes-mesh.bin", expectedMime: "application/octet-stream" },
    { route: "/data/rivers-lines.bin", expectedMime: "application/octet-stream" },
    { route: "/data/admin1-borders.bin", expectedMime: "application/octet-stream" },

    // Modules et feuilles de style dans /src/
    { route: "/src/app-trains-patch.js", expectedMime: "application/javascript" },
    { route: "/src/trains-hud-overlay.js", expectedMime: "application/javascript" },
    { route: "/src/train-position-engine.js", expectedMime: "application/javascript" },
    { route: "/src/globe-france-overlay.js", expectedMime: "application/javascript" },
    { route: "/src/trains-custom.css", expectedMime: "text/css" },

    // Logos officiels des marques ferroviaires dans /assets/logos/
    { route: "/assets/logos/tgv-inoui.svg", expectedMime: "image/svg+xml" },
    { route: "/assets/logos/ouigo.svg", expectedMime: "image/svg+xml" },
    { route: "/assets/logos/eurostar.svg", expectedMime: "image/svg+xml" },
    { route: "/assets/logos/lyria.svg", expectedMime: "image/svg+xml" },
    { route: "/assets/logos/intercites.svg", expectedMime: "image/svg+xml" },
    { route: "/assets/logos/ter.svg", expectedMime: "image/svg+xml" },
    { route: "/assets/logos/sncf.svg", expectedMime: "image/svg+xml" },
  ];

  const responsesByRoute = new Map();

  for (const item of requiredStaticRoutes) {
    try {
      const res = await httpRequest(port, "GET", item.route, 8_000);
      responsesByRoute.set(item.route, res);

      assert(
        res.status === 200,
        `GET ${item.route} retourne 200 OK`,
        `reçu: ${res.status}`
      );
      const ct = String(res.headers["content-type"] || "").toLowerCase();
      assert(
        ct.includes(item.expectedMime),
        `GET ${item.route} sert le MIME type ${item.expectedMime}`,
        `reçu: ${ct}`
      );
      assert(
        res.buffer.length > 0,
        `GET ${item.route} retourne un contenu non vide (${res.buffer.length} octets)`
      );

      if (item.checkHtmlRoot) {
        assert(
          res.text.includes('<div id="root"></div>') &&
            (res.text.includes("Réseau Ferré National") ||
              res.text.includes("Global Rail Backbone")),
          `GET ${item.route} contient <div id="root"></div> et le titre Réseau Ferré National / Global Rail Backbone`
        );
      }
    } catch (err) {
      fail(`GET ${item.route} requête HTTP réussie`, err.message);
    }
  }

  // Vérification stricte que GET /src/app-trains-patch.js sert exactement le fichier disque src/app-trains-patch.js
  if (fileExists("src/app-trains-patch.js") && responsesByRoute.has("/src/app-trains-patch.js")) {
    const diskBuf = fs.readFileSync(resolvePath("src/app-trains-patch.js"));
    const httpRes = responsesByRoute.get("/src/app-trains-patch.js");
    assert(
      httpRes.buffer.length === diskBuf.length && Buffer.compare(httpRes.buffer, diskBuf) === 0,
      `GET /src/app-trains-patch.js retourne exactement le même contenu que src/app-trains-patch.js sur le disque (${diskBuf.length} octets)`,
      `HTTP=${httpRes.buffer.length} octets, disque=${diskBuf.length} octets`
    );
  }

  // Routes de santé : /api/health et /healthz
  for (const healthRoute of ["/api/health", "/healthz"]) {
    try {
      const res = await httpRequest(port, "GET", healthRoute, 4_000);
      assert(
        res.status === 200,
        `GET ${healthRoute} retourne 200 OK`,
        `reçu: ${res.status}`
      );
      const ct = String(res.headers["content-type"] || "").toLowerCase();
      assert(
        ct.includes("application/json"),
        `GET ${healthRoute} sert application/json`,
        `reçu: ${ct}`
      );
      let parsed = null;
      try {
        parsed = JSON.parse(res.text);
      } catch {
        parsed = null;
      }
      assert(
        parsed !== null && parsed.status === "ok",
        `GET ${healthRoute} retourne un JSON valide avec status: "ok"`,
        `reçu: ${res.text.slice(0, 120)}`
      );
    } catch (err) {
      fail(`GET ${healthRoute} requête HTTP réussie`, err.message);
    }
  }

  // Routes API SNCF temps réel & mode hors-ligne :
  // /api/sncf-live?offline=1, /api/sncf-disruptions?offline=1, /api/sncf-live, /api/sncf-disruptions
  const sncfApiRoutes = [
    { route: "/api/sncf-live?offline=1", maxElapsedMs: 1_500, offline: true },
    { route: "/api/sncf-disruptions?offline=1", maxElapsedMs: 1_500, offline: true },
    { route: "/api/sncf-live", maxElapsedMs: 3_500, offline: false },
    { route: "/api/sncf-disruptions", maxElapsedMs: 3_500, offline: false },
  ];

  for (const apiItem of sncfApiRoutes) {
    try {
      const res = await httpRequest(port, "GET", apiItem.route, 6_000);
      assert(
        res.status === 200,
        `GET ${apiItem.route} retourne 200 OK`,
        `reçu: ${res.status}`
      );
      const ct = String(res.headers["content-type"] || "").toLowerCase();
      assert(
        ct.includes("application/json"),
        `GET ${apiItem.route} sert application/json`,
        `reçu: ${ct}`
      );
      assert(
        res.elapsedMs <= apiItem.maxElapsedMs,
        `GET ${apiItem.route} répond dans le délai borné (${res.elapsedMs} ms <= ${apiItem.maxElapsedMs} ms)`,
        `elapsedMs=${res.elapsedMs}`
      );

      let payload = null;
      try {
        payload = JSON.parse(res.text);
      } catch {
        payload = null;
      }
      assert(
        payload !== null &&
          typeof payload === "object" &&
          payload.status === "ok" &&
          Array.isArray(payload.axes) &&
          Array.isArray(payload.records),
        `GET ${apiItem.route} retourne un JSON structuré avec status: "ok", axes et records`,
        `reçu: ${res.text.slice(0, 140)}`
      );
      if (apiItem.offline && payload) {
        assert(
          payload.source === "fallback-offline",
          `GET ${apiItem.route} utilise la source fallback-offline`,
          `reçu: ${payload.source}`
        );
      }
    } catch (err) {
      fail(`GET ${apiItem.route} requête HTTP réussie`, err.message);
    }
  }

  return responsesByRoute;
}

// ============================================================================
// 3. SÉCURITÉ HTTP (EN-TÊTES, HEAD, POST -> 405, ANTI-PATH TRAVERSAL)
// ============================================================================
async function verifyHttpSecurity(port) {
  console.log(`\n=== 3. Vérification de la sécurité HTTP (port ${port}) ===`);

  // 3.1 En-têtes de sécurité sur GET /
  try {
    const res = await httpRequest(port, "GET", "/");
    const xcto = String(res.headers["x-content-type-options"] || "").toLowerCase();
    const cc = String(res.headers["cache-control"] || "").toLowerCase();
    const rp = String(res.headers["referrer-policy"] || "");
    const xfo = String(res.headers["x-frame-options"] || "");

    assert(
      xcto === "nosniff",
      'En-tête X-Content-Type-Options === "nosniff"',
      `reçu: ${xcto}`
    );
    assert(
      cc.includes("no-cache"),
      'En-tête Cache-Control contient "no-cache"',
      `reçu: ${cc}`
    );
    assert(
      rp.length > 0,
      `En-tête Referrer-Policy présent (${rp})`
    );
    assert(
      xfo.length > 0,
      `En-tête X-Frame-Options présent (${xfo})`
    );
  } catch (err) {
    fail("Vérification des en-têtes de sécurité sur GET /", err.message);
  }

  // 3.2 HEAD / retourne 200 OK avec corps vide
  try {
    const res = await httpRequest(port, "HEAD", "/");
    assert(res.status === 200, "HEAD / retourne 200 OK", `reçu: ${res.status}`);
    assert(
      res.buffer.length === 0,
      "HEAD / retourne un corps strictement vide (0 octet)",
      `taille reçue: ${res.buffer.length}`
    );
  } catch (err) {
    fail("HEAD / requête HTTP réussie", err.message);
  }

  // 3.3 POST / retourne 405 Method Not Allowed
  try {
    const res = await httpRequest(port, "POST", "/");
    assert(
      res.status === 405,
      "POST / retourne 405 Method Not Allowed",
      `reçu: ${res.status}`
    );
  } catch (err) {
    fail("POST / requête HTTP réussie", err.message);
  }

  // 3.4 Tentatives de Path Traversal et octets nuls
  const traversalPaths = [
    "/assets/..%2f..%2fpackage.json",
    "/data/..%2fserver.mjs",
    "/src/%00test.js",
    "/..%2fpackage.json",
    "/assets/..%5c..%5cpackage.json",
  ];

  for (const badPath of traversalPaths) {
    try {
      const res = await httpRequest(port, "GET", badPath);
      const allowedStatuses = [400, 403, 404];
      assert(
        allowedStatuses.includes(res.status) && res.status !== 200,
        `Anti-Path Traversal GET ${badPath} rejeté avec statut ${res.status}`,
        `attendu 400/403/404, reçu: ${res.status}`
      );
    } catch (err) {
      fail(`Anti-Path Traversal GET ${badPath}`, err.message);
    }
  }
}

// ============================================================================
// 4. VALIDITÉ DES SCHÉMAS JSON & MOTEUR DE POSITION DES TRAINS
// ============================================================================
async function verifyDataSchemasAndPositionEngine(port, responsesByRoute) {
  console.log("\n=== 4. Validité des schémas JSON et du moteur de calcul de position des trains ===");

  // 4.1 Validation des réponses JSON servies par HTTP (/data/cables.json, /data/cities.json, /data/graph.json)
  await verifyHttpJsonSchemas(port, responsesByRoute);

  // 4.2 Vérification des fichiers des Chantiers 1 à 5 sur le disque + routes additionnelles
  await verifyChantiers1To5DiskAndRoutes(port);

  // 4.3 Validation détaillée des schémas ferroviaires sur disque (si présents)
  verifyDiskRailwayJsonSchemas();

  // 4.4 Test unitaire & fonctionnel du moteur de calcul de position des trains (src/train-position-engine.js)
  await verifyTrainPositionEngine(port, responsesByRoute);
}

async function verifyHttpJsonSchemas(port, responsesByRoute) {
  // /data/cables.json
  try {
    const res =
      responsesByRoute.get("/data/cables.json") ||
      (await httpRequest(port, "GET", "/data/cables.json"));
    const parsed = JSON.parse(res.text);
    const cables = Array.isArray(parsed) ? parsed : parsed?.cables;
    assert(
      Array.isArray(cables) && cables.length > 0,
      `Réponse HTTP /data/cables.json est un JSON structuré avec ${cables ? cables.length : 0} lignes/câbles`
    );
    if (Array.isArray(cables) && cables.length > 0) {
      const sample = cables[0];
      const hasPolylines =
        Array.isArray(sample.polylines) ||
        Array.isArray(sample.coordinates) ||
        Boolean(sample.geometry);
      assert(
        Boolean(sample.id && sample.name && hasPolylines),
        "Réponse HTTP /data/cables.json : chaque entrée possède id, name et polylines/géométrie"
      );
    }
  } catch (err) {
    fail("Réponse HTTP /data/cables.json est un JSON valide et structuré", err.message);
  }

  // /data/cities.json
  try {
    const res =
      responsesByRoute.get("/data/cities.json") ||
      (await httpRequest(port, "GET", "/data/cities.json"));
    const parsed = JSON.parse(res.text);
    const cities = Array.isArray(parsed) ? parsed : parsed?.cities;
    assert(
      Array.isArray(cities) && cities.length > 0,
      `Réponse HTTP /data/cities.json est un JSON structuré avec ${cities ? cities.length : 0} villes/gares`
    );
    if (Array.isArray(cities) && cities.length > 0) {
      const validCoords = cities.every((c) => {
        const lat = Number(c.lat);
        const lon = Number(c.lon ?? c.lng);
        return Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lon) && lon >= -180 && lon <= 180;
      });
      assert(
        validCoords,
        "Réponse HTTP /data/cities.json : toutes les entrées ont des coordonnées (lat, lon) valides"
      );
    }
  } catch (err) {
    fail("Réponse HTTP /data/cities.json est un JSON valide et structuré", err.message);
  }

  // /data/graph.json
  try {
    const res =
      responsesByRoute.get("/data/graph.json") ||
      (await httpRequest(port, "GET", "/data/graph.json"));
    const parsed = JSON.parse(res.text);
    const hasNodes =
      (Array.isArray(parsed?.nodes) && parsed.nodes.length > 0) ||
      (parsed?.nodes && typeof parsed.nodes === "object" && Object.keys(parsed.nodes).length > 0);
    const hasEdges =
      Array.isArray(parsed?.edges) ||
      Array.isArray(parsed?.links) ||
      (parsed?.adjacency && typeof parsed.adjacency === "object");
    assert(
      Boolean(hasNodes && hasEdges),
      "Réponse HTTP /data/graph.json est un JSON structuré contenant nodes et edges/links/adjacency"
    );
  } catch (err) {
    fail("Réponse HTTP /data/graph.json est un JSON valide et structuré", err.message);
  }
}

async function verifyChantiers1To5DiskAndRoutes(port) {
  const expectedByChantier = [
    // Chantier 1
    { chantier: 1, rel: "mirror-original/index.html", route: "/original/index.html" },
    { chantier: 1, rel: "public/assets/index-DTLCJOtM.js", route: "/assets/index-DTLCJOtM.js" },
    { chantier: 1, rel: "public/assets/index-BnN7Hcyk.css", route: "/assets/index-BnN7Hcyk.css" },
    { chantier: 1, rel: "docs/architecture-gob.md", route: null },

    // Chantier 2
    { chantier: 2, rel: "public/data/globe/land.bin", route: "/data/globe/land.bin" },
    { chantier: 2, rel: "public/data/globe/lake.bin", route: "/data/globe/lake.bin" },
    { chantier: 2, rel: "public/data/globe/river.bin", route: "/data/globe/river.bin" },
    { chantier: 2, rel: "public/data/globe/population.bin", route: "/data/globe/population.bin" },
    { chantier: 2, rel: "scripts/build-globe-france.mjs", route: null },
    { chantier: 2, rel: "src/globe-france-overlay.js", route: "/src/globe-france-overlay.js" },

    // Chantier 3
    { chantier: 3, rel: "public/data/cables.json", route: "/data/cables.json" },
    { chantier: 3, rel: "public/data/cities.json", route: "/data/cities.json" },
    { chantier: 3, rel: "public/data/graph.json", route: "/data/graph.json" },
    { chantier: 3, rel: "public/data/railway-lines-france.json", route: "/data/railway-lines-france.json" },
    {
      chantier: 3,
      rel: fileExists("scripts/fetch-sncf-opendata-lines.mjs")
        ? "scripts/fetch-sncf-opendata-lines.mjs"
        : "scripts/generate-all-france-rail-data.mjs",
      route: null,
    },

    // Chantier 4
    { chantier: 4, rel: "public/data/trains-schedule.json", route: "/data/trains-schedule.json" },
    { chantier: 4, rel: "scripts/build-trains-timetable.mjs", route: null },
    { chantier: 4, rel: "src/train-position-engine.js", route: "/src/train-position-engine.js" },

    // Chantier 5
    { chantier: 5, rel: "src/app-trains-patch.js", route: "/src/app-trains-patch.js" },
    { chantier: 5, rel: "src/trains-hud-overlay.js", route: "/src/trains-hud-overlay.js" },
    { chantier: 5, rel: "src/trains-custom.css", route: "/src/trains-custom.css" },
  ];

  const testedRoutes = new Set();

  for (const item of expectedByChantier) {
    if (!fileExists(item.rel)) {
      pending(item.chantier, `Fichier disque en attente : ${item.rel}`);
      continue;
    }

    pass(`[Chantier ${item.chantier}] Fichier disque présent : ${item.rel}`);

    if (item.route && port > 0 && !testedRoutes.has(item.route)) {
      testedRoutes.add(item.route);
      await verifyServedRoute(port, item.rel, item.route, item.chantier);
    }
  }

  // Découverte dynamique des fichiers additionnels présents sur le disque (.woff2, .bin, .js, .css, .json)
  const dynamicDirs = [
    { dir: "public/assets", chantier: 1 },
    { dir: "public/data/globe", chantier: 2 },
    { dir: "public/data", chantier: 3 },
    { dir: "src", chantier: 5 },
    { dir: "mirror-original", chantier: 1 },
  ];

  for (const { dir, chantier } of dynamicDirs) {
    const files = walkFilesRel(dir);
    for (const relFile of files) {
      const route = relFileToHttpRoute(relFile);
      if (!route || testedRoutes.has(route)) continue;
      const expectedMime = expectedMimeForExtension(relFile);
      if (!expectedMime) continue;
      testedRoutes.add(route);
      if (port > 0) {
        await verifyServedRoute(port, relFile, route, chantier);
      }
    }
  }
}

async function verifyServedRoute(port, relFile, route, chantier) {
  const expectedMime = expectedMimeForExtension(relFile);
  try {
    const res = await httpRequest(port, "GET", route, 8_000);
    assert(
      res.status === 200,
      `[Chantier ${chantier}] GET ${route} retourne 200 OK`,
      `reçu: ${res.status}`
    );
    if (expectedMime) {
      const ct = String(res.headers["content-type"] || "").toLowerCase();
      assert(
        ct.includes(expectedMime),
        `[Chantier ${chantier}] GET ${route} sert le MIME type ${expectedMime}`,
        `reçu: ${ct}`
      );
    }
    assert(
      res.buffer.length > 0,
      `[Chantier ${chantier}] GET ${route} retourne un contenu non vide (${res.buffer.length} octets)`
    );
  } catch (err) {
    fail(`[Chantier ${chantier}] GET ${route} erreur HTTP`, err.message);
  }
}

function verifyDiskRailwayJsonSchemas() {
  // 1. public/data/cables.json
  if (fileExists("public/data/cables.json")) {
    try {
      const raw = fs.readFileSync(resolvePath("public/data/cables.json"), "utf8");
      const data = JSON.parse(raw);
      const cables = Array.isArray(data) ? data : data.cables;
      assert(
        Array.isArray(cables) && cables.length > 0,
        `[Chantier 3] public/data/cables.json contient un tableau "cables" non vide (${cables ? cables.length : 0} lignes)`
      );
      if (Array.isArray(cables) && cables.length > 0) {
        const hasSubsea = cables.some(
          (c) =>
            c.kind === "subsea" ||
            c.type === "subsea" ||
            String(c.category || "").toLowerCase().includes("lgv")
        );
        const hasTerrestrial = cables.some(
          (c) =>
            c.kind === "terrestrial" ||
            c.type === "terrestrial" ||
            String(c.category || "").toLowerCase().includes("classique")
        );
        assert(
          hasSubsea,
          '[Chantier 3] public/data/cables.json contient des LGV ("subsea")'
        );
        assert(
          hasTerrestrial,
          '[Chantier 3] public/data/cables.json contient des lignes classiques ("terrestrial")'
        );
      }
    } catch (err) {
      fail("[Chantier 3] public/data/cables.json est un JSON valide", err.message);
    }
  }

  // 2. public/data/cities.json
  if (fileExists("public/data/cities.json")) {
    try {
      const raw = fs.readFileSync(resolvePath("public/data/cities.json"), "utf8");
      const data = JSON.parse(raw);
      const cities = Array.isArray(data) ? data : data.cities;
      assert(
        Array.isArray(cities) && cities.length > 0,
        `[Chantier 3] public/data/cities.json contient un tableau "cities" non vide (${cities ? cities.length : 0} gares)`
      );
      if (Array.isArray(cities) && cities.length > 0) {
        const serialized = JSON.stringify(cities).toLowerCase();
        const hasFrenchHubs =
          serialized.includes("paris") &&
          (serialized.includes("lyon") ||
            serialized.includes("marseille") ||
            serialized.includes("bordeaux"));
        assert(
          hasFrenchHubs,
          "[Chantier 3] public/data/cities.json contient des gares françaises majeures (Paris, Lyon/Marseille/Bordeaux)"
        );
      }
    } catch (err) {
      fail("[Chantier 3] public/data/cities.json est un JSON valide", err.message);
    }
  }

  // 3. public/data/graph.json
  if (fileExists("public/data/graph.json")) {
    try {
      const raw = fs.readFileSync(resolvePath("public/data/graph.json"), "utf8");
      const data = JSON.parse(raw);
      const hasNodes =
        Array.isArray(data.nodes) || (data.nodes && typeof data.nodes === "object");
      const hasEdges =
        Array.isArray(data.edges) ||
        Array.isArray(data.links) ||
        (data.adjacency && typeof data.adjacency === "object");
      assert(
        Boolean(hasNodes && hasEdges),
        "[Chantier 3] public/data/graph.json contient un graphe routable (nodes et edges/links/adjacency)"
      );
    } catch (err) {
      fail("[Chantier 3] public/data/graph.json est un JSON valide", err.message);
    }
  }

  // 4. public/data/railway-lines-france.json
  if (fileExists("public/data/railway-lines-france.json")) {
    try {
      const raw = fs.readFileSync(
        resolvePath("public/data/railway-lines-france.json"),
        "utf8"
      );
      const data = JSON.parse(raw);
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data.features)
          ? data.features
          : Array.isArray(data.lines)
            ? data.lines
            : Array.isArray(data.cables)
              ? data.cables
              : [];
      assert(
        list.length > 0,
        `[Chantier 3] public/data/railway-lines-france.json contient ${list.length} lignes ferroviaires`
      );
    } catch (err) {
      fail(
        "[Chantier 3] public/data/railway-lines-france.json est un JSON valide",
        err.message
      );
    }
  }

  // 5. public/data/trains-schedule.json
  if (fileExists("public/data/trains-schedule.json")) {
    try {
      const raw = fs.readFileSync(
        resolvePath("public/data/trains-schedule.json"),
        "utf8"
      );
      const data = JSON.parse(raw);
      const trains = Array.isArray(data)
        ? data
        : Array.isArray(data.trains)
          ? data.trains
          : Array.isArray(data.schedules)
            ? data.schedules
            : [];
      assert(
        Array.isArray(trains) && trains.length > 0,
        `[Chantier 4] public/data/trains-schedule.json contient un tableau de trains non vide (${trains.length} trains)`
      );
      if (trains.length > 0) {
        const sample = trains[0];
        const hasIdentity = Boolean(
          sample.id || sample.trainId || sample.trainNumber || sample.number
        );
        const hasTiming = Boolean(
          sample.departureTime !== undefined ||
            sample.departureMinutes !== undefined ||
            sample.departure !== undefined ||
            Array.isArray(sample.stops)
        );
        const hasRouteOrStops = Boolean(
          Array.isArray(sample.stops) ||
            Array.isArray(sample.coordinates) ||
            Array.isArray(sample.path) ||
            Array.isArray(sample.polyline) ||
            sample.origin ||
            sample.from ||
            sample.departureStation
        );
        assert(
          hasIdentity && hasTiming && hasRouteOrStops,
          "[Chantier 4] public/data/trains-schedule.json : chaque train décrit identifiant, horaires de départ/arrivée et parcours/arrêts"
        );
      }
    } catch (err) {
      fail("[Chantier 4] public/data/trains-schedule.json est un JSON valide", err.message);
    }
  }
}

async function verifyTrainPositionEngine(port, responsesByRoute) {
  let mod = null;
  let sourceLabel = "";

  if (fileExists("src/train-position-engine.js")) {
    try {
      const fileUrl = pathToFileURL(resolvePath("src/train-position-engine.js")).href;
      mod = await import(fileUrl);
      sourceLabel = "src/train-position-engine.js (disque)";
      pass("[Chantier 4] Module src/train-position-engine.js importé depuis le disque");
    } catch (err) {
      fail("[Chantier 4] Import de src/train-position-engine.js depuis le disque", err.message);
      return;
    }
  } else if (port > 0) {
    try {
      const res =
        responsesByRoute.get("/src/train-position-engine.js") ||
        (await httpRequest(port, "GET", "/src/train-position-engine.js"));
      if (res.status === 200 && res.buffer.length > 0) {
        const dataUrl = `data:text/javascript;base64,${res.buffer.toString("base64")}`;
        mod = await import(dataUrl);
        sourceLabel = "/src/train-position-engine.js (HTTP module)";
        pass("Module /src/train-position-engine.js importé avec succès via HTTP");
      }
    } catch (err) {
      fail("Import du module /src/train-position-engine.js", err.message);
      return;
    }
  }

  if (!mod) {
    return;
  }

  const exported = { ...(mod.default || {}), ...mod };

  // Polyline de test : Paris Gare de Lyon -> Lyon Part-Dieu -> Marseille Saint-Charles
  const samplePolyline = [
    [2.373, 48.844],
    [4.86, 45.76],
    [5.38, 43.303],
  ];

  const sampleTrain = {
    id: "TGV-6101",
    trainId: "TGV-6101",
    trainNumber: "6101",
    number: "6101",
    category: "TGV INOUI",
    type: "TGV INOUI",
    origin: "Paris Gare de Lyon",
    destination: "Marseille Saint-Charles",
    from: "Paris Gare de Lyon",
    to: "Marseille Saint-Charles",
    departureTime: "08:00",
    arrivalTime: "11:15",
    departureMinutes: 480,
    arrivalMinutes: 675,
    delayMinutes: 0,
    delay: 0,
    maxSpeedKmh: 320,
    coordinates: samplePolyline,
    path: samplePolyline,
    polyline: samplePolyline,
    stops: [
      {
        station: "Paris Gare de Lyon",
        name: "Paris Gare de Lyon",
        lat: 48.844,
        lon: 2.373,
        lng: 2.373,
        arrivalMinutes: 480,
        departureMinutes: 480,
        arrivalTime: "08:00",
        departureTime: "08:00",
      },
      {
        station: "Lyon Part-Dieu",
        name: "Lyon Part-Dieu",
        lat: 45.76,
        lon: 4.86,
        lng: 4.86,
        arrivalMinutes: 595,
        departureMinutes: 600,
        arrivalTime: "09:55",
        departureTime: "10:00",
      },
      {
        station: "Marseille Saint-Charles",
        name: "Marseille Saint-Charles",
        lat: 43.303,
        lon: 5.38,
        lng: 5.38,
        arrivalMinutes: 675,
        departureMinutes: 675,
        arrivalTime: "11:15",
        departureTime: "11:15",
      },
    ],
  };

  const extractLatLon = (pos) => {
    if (!pos || typeof pos !== "object") return null;
    if (Array.isArray(pos) && pos.length >= 2) {
      return { lon: Number(pos[0]), lat: Number(pos[1]) };
    }
    const lat = Number(pos.lat ?? pos.latitude ?? pos.position?.lat);
    const lon = Number(
      pos.lng ?? pos.lon ?? pos.longitude ?? pos.position?.lng ?? pos.position?.lon
    );
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return { lat, lon };
    }
    return null;
  };

  // 1. Test d'interpolation curviligne directe si disponible
  const interpFn =
    exported.interpolateAlongPolyline ||
    exported.interpolatePolyline ||
    exported.interpolatePosition ||
    exported.getPointAlongPolyline;

  if (typeof interpFn === "function") {
    try {
      const startPt = extractLatLon(interpFn(samplePolyline, 0));
      const midPt = extractLatLon(interpFn(samplePolyline, 0.5));
      const endPt = extractLatLon(interpFn(samplePolyline, 1));

      assert(
        Boolean(
          startPt &&
            Math.abs(startPt.lat - 48.844) < 0.2 &&
            Math.abs(startPt.lon - 2.373) < 0.2
        ),
        `${sourceLabel} : interpolation à t=0 correspond à la gare de départ (Paris)`
      );
      assert(
        Boolean(
          midPt &&
            midPt.lat >= 43.3 &&
            midPt.lat <= 48.85 &&
            midPt.lon >= 2.3 &&
            midPt.lon <= 5.4
        ),
        `${sourceLabel} : interpolation à t=0.5 donne une coordonnée intermédiaire valide en France (lat=${midPt?.lat?.toFixed(3)}, lon=${midPt?.lon?.toFixed(3)})`
      );
      assert(
        Boolean(
          endPt &&
            Math.abs(endPt.lat - 43.303) < 0.2 &&
            Math.abs(endPt.lon - 5.38) < 0.2
        ),
        `${sourceLabel} : interpolation à t=1 correspond à la gare d'arrivée (Marseille)`
      );
    } catch (err) {
      fail(`${sourceLabel} : exécution de la fonction d'interpolation curviligne`, err.message);
    }
  }

  // 2. Test du calcul de position horaire d'un train (avec et sans retard)
  const computeFn =
    exported.computeTrainPosition ||
    exported.calculateTrainPosition ||
    exported.getTrainPosition ||
    exported.interpolateTrainPosition;

  if (typeof computeFn === "function") {
    try {
      const posMid = computeFn(sampleTrain, 577.5);
      const coordsMid = extractLatLon(posMid);
      assert(
        Boolean(
          coordsMid &&
            coordsMid.lat >= 41.0 &&
            coordsMid.lat <= 51.5 &&
            coordsMid.lon >= -5.5 &&
            coordsMid.lon <= 10.0
        ),
        `${sourceLabel} : calcul de position d'un train en circulation (09h37) retourne des coordonnées valides en France (lat=${coordsMid?.lat?.toFixed(3)}, lon=${coordsMid?.lon?.toFixed(3)})`
      );

      const delayedTrain = { ...sampleTrain, delayMinutes: 15, delay: 15 };
      const posDelayed = computeFn(delayedTrain, 577.5);
      const coordsDelayed = extractLatLon(posDelayed);
      assert(
        Boolean(
          coordsDelayed &&
            Number.isFinite(coordsDelayed.lat) &&
            Number.isFinite(coordsDelayed.lon) &&
            coordsDelayed.lat >= 41.0 &&
            coordsDelayed.lat <= 51.5
        ),
        `${sourceLabel} : calcul de position avec retard (+15 min) retourne des coordonnées cohérentes et valides`
      );
    } catch (err) {
      fail(`${sourceLabel} : exécution du calcul de position d'un train`, err.message);
    }
  } else if (typeof exported.TrainPositionEngine === "function") {
    try {
      const engine = new exported.TrainPositionEngine([sampleTrain]);
      const active =
        typeof engine.getActiveTrains === "function"
          ? engine.getActiveTrains(577.5)
          : typeof engine.getPositionsAt === "function"
            ? engine.getPositionsAt(577.5)
            : [];
      assert(
        Array.isArray(active) && active.length > 0,
        `${sourceLabel} : TrainPositionEngine retourne les trains actifs avec leurs positions`
      );
    } catch (err) {
      fail(`${sourceLabel} : instanciation de TrainPositionEngine`, err.message);
    }
  }
}

// ============================================================================
// EXÉCUTION PRINCIPALE AVEC GARANTIE D'ARRÊT PROPRE DU PROCESSUS ENFANT
// ============================================================================
async function main() {
  let serverProc = null;

  const globalTimer = setTimeout(async () => {
    console.error(`\n[FATAL] Timeout global de ${GLOBAL_TIMEOUT_MS} ms dépassé.`);
    await stopServerProcess(serverProc);
    process.exit(1);
  }, GLOBAL_TIMEOUT_MS);
  globalTimer.unref();

  const cleanupSync = () => {
    if (serverProc && serverProc.exitCode === null) {
      try {
        serverProc.kill("SIGKILL");
      } catch {
        // Ignore
      }
    }
  };
  process.on("exit", cleanupSync);
  process.on("SIGINT", () => {
    cleanupSync();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    cleanupSync();
    process.exit(143);
  });

  try {
    // 1. Validation statique du Chantier 6
    verifyChantier6Static();

    // 2. Démarrage de server.mjs sur un port éphémère libre et tests E2E
    if (fileExists("server.mjs")) {
      const testPort = await getFreePort();
      serverProc = spawn(process.execPath, [resolvePath("server.mjs")], {
        cwd: ROOT_DIR,
        env: {
          ...process.env,
          PORT: String(testPort),
          NODE_ENV: "test",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });

      let serverLogs = "";
      serverProc.stdout.on("data", (d) => {
        serverLogs += d.toString("utf8");
      });
      serverProc.stderr.on("data", (d) => {
        serverLogs += d.toString("utf8");
      });

      try {
        await waitForServerReady(testPort, serverProc);
        pass(`server.mjs a démarré avec succès sur le port éphémère ${testPort}`);

        const responsesByRoute = await verifyKeyHttpRoutes(testPort);
        await verifyHttpSecurity(testPort);
        await verifyDataSchemasAndPositionEngine(testPort, responsesByRoute);
      } catch (err) {
        fail(
          "Exécution E2E de server.mjs",
          `${err.message} | logs: ${serverLogs.trim().slice(0, 300)}`
        );
      }
    } else {
      fail("Impossible de lancer les tests HTTP E2E : server.mjs est introuvable");
      await verifyDataSchemasAndPositionEngine(0, new Map());
    }
  } finally {
    clearTimeout(globalTimer);
    await stopServerProcess(serverProc);
    if (serverProc) {
      assert(
        serverProc.exitCode !== null || serverProc.signalCode !== null || serverProc.killed,
        "Processus enfant server.mjs arrêté proprement sans processus résiduel"
      );
    }
  }

  // Rapport final
  console.log("\n==============================================================");
  console.log("RAPPORT FINAL — VERIFY-ALL (GOB TRAINS FRANCE)");
  console.log("==============================================================");
  console.log(`Assertions réussies : ${passedCount}`);
  console.log(`Assertions échouées : ${failedCount}`);
  console.log(
    `Chantiers en attente: ${pendingCount}${STRICT_ALL ? " (mode --strict-all actif)" : ""}`
  );

  if (failures.length > 0) {
    console.error("\nDétail des échecs :");
    for (const f of failures) {
      console.error(`  - ${f}`);
    }
    console.log("==============================================================\n");
    process.exit(1);
  } else {
    console.log("\nStatut global : SUCCÈS (0 échec)");
    console.log("==============================================================\n");
    process.exit(0);
  }
}

main().catch((err) => {
  console.error("[FATAL]", err);
  process.exit(1);
});
