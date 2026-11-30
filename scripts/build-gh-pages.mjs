#!/usr/bin/env node
/**
 * scripts/build-gh-pages.mjs
 *
 * Prepare et verifie le dossier public/ pour un deploiement GitHub Pages 100% statique et autonome :
 * 1. Synchronise recursivement tous les fichiers de src/ vers public/src/ :
 *    - Supprime tout fichier obsolete dans public/src/ qui n'existerait plus dans src/ (via fs.unlinkSync)
 *    - Copie chaque fichier de src/ vers public/src/ et verifie par Buffer.compare + SHA-256 l'identite binaire stricte
 * 2. Synchronise tous les fichiers binaires .bin de public/data/globe/ vers public/data/
 *    ainsi que tous les alias requis, et verifie leur presence et taille > 0 dans les deux dossiers
 * 3. Verifie que tous les logos requis dans public/assets/logos/ sont presents et non vides (size > 0)
 * 4. Verifie la presence des fichiers JSON de donnees dans public/data/ et de public/.nojekyll
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, "..");
export const SRC_DIR = path.join(ROOT_DIR, "src");
export const PUBLIC_DIR = path.join(ROOT_DIR, "public");
export const PUBLIC_SRC_DIR = path.join(PUBLIC_DIR, "src");
export const PUBLIC_DATA_DIR = path.join(PUBLIC_DIR, "data");
export const PUBLIC_GLOBE_DIR = path.join(PUBLIC_DATA_DIR, "globe");
export const PUBLIC_LOGOS_DIR = path.join(PUBLIC_DIR, "assets", "logos");
export const NOJEKYLL_PATH = path.join(PUBLIC_DIR, ".nojekyll");

export const REQUIRED_LOGOS = Object.freeze([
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
]);

export const REQUIRED_DATA_BINS = Object.freeze([
  "borders.bin",
  "admin1.bin",
  "land.bin",
  "lake.bin",
  "river.bin",
  "country-borders.bin",
  "admin1-borders.bin",
  "land-mesh.bin",
  "lakes-mesh.bin",
  "rivers-lines.bin",
  "population.bin",
]);

export const REQUIRED_DATA_JSON = Object.freeze([
  "cables.json",
  "cities.json",
  "graph.json",
  "railway-lines-france.json",
  "trains-schedule.json",
]);

const BIN_ALIASES = Object.freeze([
  { source: "country-borders.bin", alias: "borders.bin", alwaysSync: true },
  { source: "admin1-borders.bin", alias: "admin1.bin", alwaysSync: true },
  { source: "land-mesh.bin", alias: "land.bin", alwaysSync: true },
  { source: "lakes-mesh.bin", alias: "lake.bin", alwaysSync: true },
  { source: "rivers-lines.bin", alias: "river.bin", alwaysSync: true },
]);

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

function relFromRoot(absPath) {
  return path.relative(ROOT_DIR, absPath).split(path.sep).join("/");
}

function sha256Buffer(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function verifyIdenticalBuffers(srcPath, destPath) {
  const srcBuf = fs.readFileSync(srcPath);
  const destBuf = fs.readFileSync(destPath);
  if (srcBuf.length !== destBuf.length || Buffer.compare(srcBuf, destBuf) !== 0) {
    throw new Error(
      `Desynchronisation binaire detectee entre ${relFromRoot(srcPath)} (${srcBuf.length} octets) et ${relFromRoot(destPath)} (${destBuf.length} octets)`
    );
  }
  const srcHash = sha256Buffer(srcBuf);
  const destHash = sha256Buffer(destBuf);
  if (srcHash !== destHash) {
    throw new Error(
      `Hash SHA-256 different entre ${relFromRoot(srcPath)} (${srcHash}) et ${relFromRoot(destPath)} (${destHash})`
    );
  }
  return { bytes: destBuf.length, sha256: destHash };
}

function pruneObsoleteFilesRecursive(sourceDir, targetDir) {
  if (!fs.existsSync(targetDir)) return;

  const entries = fs.readdirSync(targetDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const srcPath = path.join(sourceDir, entry.name);
    const destPath = path.join(targetDir, entry.name);

    if (entry.isDirectory()) {
      const srcHasDir = fs.existsSync(srcPath) && fs.statSync(srcPath).isDirectory();
      pruneObsoleteFilesRecursive(srcPath, destPath);
      if (!srcHasDir) {
        const remaining = fs.readdirSync(destPath);
        if (remaining.length === 0) {
          fs.rmdirSync(destPath);
        }
      }
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      const srcHasFile = fs.existsSync(srcPath) && fs.statSync(srcPath).isFile();
      if (!srcHasFile) {
        fs.unlinkSync(destPath);
      }
    }
  }
}

function copyDirectoryRecursive(sourceDir, targetDir, summaryList) {
  fs.mkdirSync(targetDir, { recursive: true });
  const entries = fs.readdirSync(sourceDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const srcPath = path.join(sourceDir, entry.name);
    const destPath = path.join(targetDir, entry.name);

    if (entry.isDirectory()) {
      copyDirectoryRecursive(srcPath, destPath, summaryList);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
      const { bytes, sha256 } = verifyIdenticalBuffers(srcPath, destPath);
      summaryList.push({
        category: "src",
        source: relFromRoot(srcPath),
        target: relFromRoot(destPath),
        bytes,
        sha256,
      });
    }
  }
}

export function buildGhPages(options = {}) {
  const quiet = Boolean(options.quiet);
  const syncedFiles = [];
  const verifiedLogos = [];
  const verifiedBins = [];
  const verifiedJson = [];

  if (!fs.existsSync(SRC_DIR)) {
    throw new Error(`Dossier source introuvable: ${SRC_DIR}`);
  }
  if (!fs.existsSync(PUBLIC_GLOBE_DIR)) {
    throw new Error(`Dossier data/globe introuvable: ${PUBLIC_GLOBE_DIR}`);
  }

  // 1. Nettoyage des fichiers obsoletes dans public/src/* puis copie verifiee de src/* vers public/src/*
  pruneObsoleteFilesRecursive(SRC_DIR, PUBLIC_SRC_DIR);
  copyDirectoryRecursive(SRC_DIR, PUBLIC_SRC_DIR, syncedFiles);

  // 2. Garantir les alias dans public/data/globe/ avant synchronisation vers public/data/
  for (const { source, alias, alwaysSync } of BIN_ALIASES) {
    const srcBinPath = path.join(PUBLIC_GLOBE_DIR, source);
    const aliasGlobePath = path.join(PUBLIC_GLOBE_DIR, alias);
    if (fs.existsSync(srcBinPath) && (alwaysSync || !fs.existsSync(aliasGlobePath))) {
      fs.copyFileSync(srcBinPath, aliasGlobePath);
      const { bytes, sha256 } = verifyIdenticalBuffers(srcBinPath, aliasGlobePath);
      syncedFiles.push({
        category: "globe-alias",
        source: relFromRoot(srcBinPath),
        target: relFromRoot(aliasGlobePath),
        bytes,
        sha256,
      });
    }
  }

  // 3. Copie de tous les .bin de public/data/globe/*.bin vers public/data/*.bin
  fs.mkdirSync(PUBLIC_DATA_DIR, { recursive: true });
  const globeEntries = fs
    .readdirSync(PUBLIC_GLOBE_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".bin"))
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of globeEntries) {
    const srcBin = path.join(PUBLIC_GLOBE_DIR, entry.name);
    const destBin = path.join(PUBLIC_DATA_DIR, entry.name);
    fs.copyFileSync(srcBin, destBin);
    const { bytes, sha256 } = verifyIdenticalBuffers(srcBin, destBin);
    syncedFiles.push({
      category: "data-bin",
      source: relFromRoot(srcBin),
      target: relFromRoot(destBin),
      bytes,
      sha256,
    });
  }

  // Verification explicite des alias dans public/data/
  for (const { source, alias } of BIN_ALIASES) {
    const srcDataBin = path.join(PUBLIC_DATA_DIR, source);
    const aliasDataBin = path.join(PUBLIC_DATA_DIR, alias);
    if (fs.existsSync(srcDataBin) && !fs.existsSync(aliasDataBin)) {
      fs.copyFileSync(srcDataBin, aliasDataBin);
      const { bytes, sha256 } = verifyIdenticalBuffers(srcDataBin, aliasDataBin);
      syncedFiles.push({
        category: "data-alias",
        source: relFromRoot(srcDataBin),
        target: relFromRoot(aliasDataBin),
        bytes,
        sha256,
      });
    }
  }

  // Verification stricte de tous les fichiers REQUIRED_DATA_BINS dans public/data/globe/ et public/data/
  for (const binName of REQUIRED_DATA_BINS) {
    const globeBinPath = path.join(PUBLIC_GLOBE_DIR, binName);
    const dataBinPath = path.join(PUBLIC_DATA_DIR, binName);

    if (!fs.existsSync(globeBinPath) || !fs.statSync(globeBinPath).isFile()) {
      throw new Error(`Fichier binaire requis manquant dans public/data/globe/: ${binName}`);
    }
    if (!fs.existsSync(dataBinPath) || !fs.statSync(dataBinPath).isFile()) {
      throw new Error(`Fichier binaire requis manquant dans public/data/: ${binName}`);
    }

    const globeStat = fs.statSync(globeBinPath);
    const dataStat = fs.statSync(dataBinPath);
    if (globeStat.size <= 0) {
      throw new Error(`Fichier binaire vide dans public/data/globe/: ${binName}`);
    }
    if (dataStat.size <= 0) {
      throw new Error(`Fichier binaire vide dans public/data/: ${binName}`);
    }

    const { bytes, sha256 } = verifyIdenticalBuffers(globeBinPath, dataBinPath);
    verifiedBins.push({
      name: binName,
      globeTarget: relFromRoot(globeBinPath),
      dataTarget: relFromRoot(dataBinPath),
      bytes,
      sha256,
    });
  }

  // 4. Verification explicite des logos requis dans public/assets/logos/
  for (const logoName of REQUIRED_LOGOS) {
    const logoPath = path.join(PUBLIC_LOGOS_DIR, logoName);
    if (!fs.existsSync(logoPath) || !fs.statSync(logoPath).isFile()) {
      throw new Error(`Logo requis manquant pour GitHub Pages: ${relFromRoot(logoPath)}`);
    }
    const stat = fs.statSync(logoPath);
    if (stat.size <= 0) {
      throw new Error(`Logo requis vide (0 octet): ${relFromRoot(logoPath)}`);
    }
    const sha256 = sha256Buffer(fs.readFileSync(logoPath));
    verifiedLogos.push({
      name: logoName,
      target: relFromRoot(logoPath),
      bytes: stat.size,
      sha256,
    });
  }

  // 5. Verification explicite des fichiers JSON requis dans public/data/
  for (const jsonName of REQUIRED_DATA_JSON) {
    const jsonPath = path.join(PUBLIC_DATA_DIR, jsonName);
    if (!fs.existsSync(jsonPath) || !fs.statSync(jsonPath).isFile()) {
      throw new Error(`Fichier JSON requis manquant dans public/data/: ${relFromRoot(jsonPath)}`);
    }
    const stat = fs.statSync(jsonPath);
    if (stat.size <= 0) {
      throw new Error(`Fichier JSON requis vide (0 octet): ${relFromRoot(jsonPath)}`);
    }
    verifiedJson.push({
      name: jsonName,
      target: relFromRoot(jsonPath),
      bytes: stat.size,
    });
  }

  // 6. Creation et verification de public/.nojekyll (fichier vide)
  fs.writeFileSync(NOJEKYLL_PATH, "", "utf8");
  if (!fs.existsSync(NOJEKYLL_PATH) || !fs.statSync(NOJEKYLL_PATH).isFile()) {
    throw new Error(`Fichier .nojekyll manquant: ${relFromRoot(NOJEKYLL_PATH)}`);
  }
  const nojekyllStat = fs.statSync(NOJEKYLL_PATH);
  syncedFiles.push({
    category: "nojekyll",
    source: "(generated)",
    target: relFromRoot(NOJEKYLL_PATH),
    bytes: nojekyllStat.size,
  });

  const totalBytes = syncedFiles.reduce((acc, item) => acc + item.bytes, 0);

  if (!quiet) {
    console.log("========================================================================");
    console.log("[build-gh-pages] Preparation du dossier statique public/ pour GitHub Pages");
    console.log("========================================================================");
    for (const item of syncedFiles) {
      const sizeLabel = formatBytes(item.bytes).padStart(10, " ");
      console.log(
        `[${item.category.padEnd(11, " ")}] ${item.target.padEnd(38, " ")} | ${sizeLabel} (${item.bytes} octets)`
      );
    }
    console.log("------------------------------------------------------------------------");
    console.log(
      `[build-gh-pages] Logos verifies (${verifiedLogos.length}/${REQUIRED_LOGOS.length}) : ${verifiedLogos.map((l) => l.name).join(", ")}`
    );
    console.log(
      `[build-gh-pages] Bins verifies  (${verifiedBins.length}/${REQUIRED_DATA_BINS.length}) : ${verifiedBins.map((b) => b.name).join(", ")}`
    );
    console.log(
      `[build-gh-pages] JSON verifies  (${verifiedJson.length}/${REQUIRED_DATA_JSON.length}) : ${verifiedJson.map((j) => j.name).join(", ")}`
    );
    console.log("------------------------------------------------------------------------");
    console.log(
      `[build-gh-pages] Total synchronise : ${syncedFiles.length} fichiers (${formatBytes(totalBytes)} / ${totalBytes} octets)`
    );
    console.log("========================================================================");
  }

  return {
    syncedFiles,
    verifiedLogos,
    verifiedBins,
    verifiedJson,
    totalFiles: syncedFiles.length,
    totalBytes,
  };
}

const isMainModule =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  try {
    buildGhPages();
  } catch (err) {
    console.error(`[build-gh-pages] Erreur: ${err?.message || String(err)}`);
    process.exit(1);
  }
}
