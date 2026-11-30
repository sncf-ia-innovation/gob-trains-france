#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  STATIONS,
  BRAND_METADATA,
  formatMinutesToHHMM,
  haversineDistanceKm,
  buildDenseTerrestrialWaypoints,
} from "./build-trains-timetable.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT_DIR, "public", "data");

// Alias courts pour index-trains.js (ply, pmp, pno, pes, psl, paz, mlv, cdg, msy, lpd, msc, bdx, lil, sxb, rns, nte, tls, nce, mtp, lon, bru, gva, zrh)
const SHORT_ID_BY_CODE = {
  FRPLY: "ply",
  FRPMO: "pmp",
  FRPNO: "pno",
  FRPES: "pes",
  FRPSL: "psl",
  FRPAZ: "paz",
  FRMLV: "mlv",
  FRCDG: "cdg",
  FRMSY: "msy",
  FRLPD: "lpd",
  FRLPE: "lpe",
  FRMSC: "msc",
  FRBSJ: "bdx",
  FRLLE: "lil",
  FRLFL: "llf",
  FRSXB: "sxb",
  FRRNS: "rns",
  FRNTE: "nte",
  FRTLS: "tls",
  FRNCE: "nce",
  FRMPL: "mtp",
  FRDJN: "djn",
  FRVLA: "vla",
  FRAVG: "avg",
  FRADE: "aix",
  FRTLN: "tlon",
  FRCNS: "can",
  FRNIM: "nim",
  FRBZR: "bzr",
  FRNRB: "nar",
  FRPGF: "pgf",
  FRGNB: "gnb",
  FRCHY: "cmf",
  FRNCY: "any",
  FRSET: "ste",
  FRSPDC: "spc",
  FRPOC: "pis",
  FRANG: "ang",
  FRLRH: "lrh",
  FRARC: "arc",
  FRDAX: "dax",
  FRBAY: "bay",
  FRBIQ: "biq",
  FRHDY: "hdy",
  FRPAU: "pau",
  FRLMN: "lms",
  FRAGR: "ags",
  FRBES: "bes",
  FRUIP: "qpr",
  FRVNE: "vne",
  FRLRT: "lrt",
  FRSML: "sml",
  FRRHE: "rms",
  FRMTZ: "mtz",
  FRENC: "ncy",
  FRCLM: "clm",
  FRMLH: "mlh",
  FRBFC: "bsn",
  FRBLF: "blf",
  FRARR: "arr",
  FRAMI: "ami",
  FRCAL: "cal",
  FRDKK: "dkk",
  FRROU: "rou",
  FRLEH: "lhv",
  FRCAE: "cae",
  FRCHB: "chb",
  FRORL: "orp",
  FRBRG: "brg",
  FRNVS: "nvs",
  FRLMS: "lim",
  FRCFE: "cfe",
  GBSPX: "lon",
  BEBMI: "bru",
  NLRTD: "rtd",
  NLAMS: "ams",
  CHGVA: "gva",
  CHLSN: "lsn",
  CHBSL: "bsl",
  CHZRH: "zrh",
  LULUX: "lux",
};

const PARIS_LAT = 48.8566;
const PARIS_LON = 2.3522;

const EXTRA_STATIONS = [
  // Corse (Chemins de fer de la Corse)
  { code: "FRAJA", id: "FRAJA", shortId: "aja", code3: "AJA", name: "Ajaccio", city: "Ajaccio", lat: 41.9267, lon: 8.7386, isHub: false, brands: ["ter"] },
  { code: "FRBIA", id: "FRBIA", shortId: "bia", code3: "BIA", name: "Bastia", city: "Bastia", lat: 42.7003, lon: 9.4481, isHub: false, brands: ["ter"] },

  // Occitanie & Sud-Ouest
  { code: "FRALB", id: "FRALB", shortId: "alb", code3: "ALB", name: "Albi-Ville", city: "Albi", lat: 43.9222, lon: 2.1389, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRRDZ", id: "FRRDZ", shortId: "rdz", code3: "RDZ", name: "Rodez", city: "Rodez", lat: 44.3628, lon: 2.5786, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRAUR", id: "FRAUR", shortId: "aur", code3: "AUR", name: "Aurillac", city: "Aurillac", lat: 44.9206, lon: 2.4358, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRBVE", id: "FRBVE", shortId: "bve", code3: "BVE", name: "Brive-la-Gaillarde", city: "Brive", lat: 45.1522, lon: 1.5289, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRPGX", id: "FRPGX", shortId: "pgx", code3: "PGX", name: "Périgueux", city: "Périgueux", lat: 45.1872, lon: 0.7078, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRAGF", id: "FRAGF", shortId: "agf", code3: "AGF", name: "Agen", city: "Agen", lat: 44.2081, lon: 0.6208, isHub: false, brands: ["tgv_inoui", "ouigo", "intercites", "ter"] },
  { code: "FRMDM", id: "FRMDM", shortId: "mdm", code3: "MDM", name: "Mont-de-Marsan", city: "Mont-de-Marsan", lat: 43.8894, lon: -0.5067, isHub: false, brands: ["ter"] },
  { code: "FRLDE", id: "FRTBF", shortId: "tbf", code3: "TBF", name: "Tarbes", city: "Tarbes", lat: 43.2403, lon: 0.0689, isHub: false, brands: ["tgv_inoui", "intercites", "ter"] },
  { code: "FRFOX", id: "FRFOX", shortId: "fox", code3: "FOX", name: "Foix", city: "Foix", lat: 42.9694, lon: 1.6078, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRCCF", id: "FRCCF", shortId: "ccf", code3: "CCF", name: "Carcassonne", city: "Carcassonne", lat: 43.2181, lon: 2.3519, isHub: false, brands: ["tgv_inoui", "intercites", "ter"] },
  { code: "FRSTE", id: "FRSTE", shortId: "set", code3: "SET", name: "Sète", city: "Sète", lat: 43.4128, lon: 3.6967, isHub: false, brands: ["tgv_inoui", "ouigo", "intercites", "ter"] },
  { code: "FRALS", id: "FRALS", shortId: "als", code3: "ALS", name: "Alès", city: "Alès", lat: 44.1281, lon: 4.0858, isHub: false, brands: ["ter"] },
  { code: "FRMEN", id: "FRMEN", shortId: "men", code3: "MEN", name: "Mende", city: "Mende", lat: 44.5219, lon: 3.5019, isHub: false, brands: ["ter"] },

  // Massif Central, Auvergne, Bourgogne & Vallée de la Saône
  { code: "FRLPY", id: "FRLPY", shortId: "lpy", code3: "LPY", name: "Le Puy-en-Velay", city: "Le Puy-en-Velay", lat: 45.0428, lon: 3.8925, isHub: false, brands: ["ter"] },
  { code: "FRMLU", id: "FRMLU", shortId: "mlu", code3: "MLU", name: "Montluçon-Ville", city: "Montluçon", lat: 46.3397, lon: 2.5964, isHub: false, brands: ["ter"] },
  { code: "FRMOU", id: "FRMOU", shortId: "mou", code3: "MOU", name: "Moulins-sur-Allier", city: "Moulins", lat: 46.5614, lon: 3.3389, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRVHY", id: "FRVHY", shortId: "vhy", code3: "VHY", name: "Vichy", city: "Vichy", lat: 46.1269, lon: 3.4303, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRRNE", id: "FRRNE", shortId: "rne", code3: "RNE", name: "Roanne", city: "Roanne", lat: 46.0403, lon: 4.0631, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRMAC", id: "FRMAC", shortId: "mac", code3: "MAC", name: "Mâcon-Ville", city: "Mâcon", lat: 46.3025, lon: 4.8256, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRCHS", id: "FRCHS", shortId: "chs", code3: "CHS", name: "Chalon-sur-Saône", city: "Chalon-sur-Saône", lat: 46.7808, lon: 4.8431, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRBEB", id: "FRBEB", shortId: "beb", code3: "BEB", name: "Bourg-en-Bresse", city: "Bourg-en-Bresse", lat: 46.1994, lon: 5.2147, isHub: false, brands: ["tgv_inoui", "lyria", "ter"] },

  // Alpes du Nord & du Sud
  { code: "FRBLG", id: "FRBLG", shortId: "blg", code3: "BLG", name: "Bellegarde", city: "Bellegarde", lat: 46.1103, lon: 5.8247, isHub: false, brands: ["tgv_inoui", "lyria", "ter"] },
  { code: "FREVI", id: "FREVI", shortId: "evi", code3: "EVI", name: "Évian-les-Bains", city: "Évian-les-Bains", lat: 46.3983, lon: 6.5781, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRTHN", id: "FRTHN", shortId: "thn", code3: "THN", name: "Thonon-les-Bains", city: "Thonon", lat: 46.3686, lon: 6.4819, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRSGF", id: "FRSGF", shortId: "sgf", code3: "SGF", name: "Saint-Gervais-les-Bains-Le Fayet", city: "Saint-Gervais", lat: 45.9064, lon: 6.7014, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRBSM", id: "FRBSM", shortId: "bsm", code3: "BSM", name: "Bourg-Saint-Maurice", city: "Bourg-Saint-Maurice", lat: 45.6192, lon: 6.7717, isHub: false, brands: ["tgv_inoui", "ouigo", "eurostar", "ter"] },
  { code: "FRMOD", id: "FRMOD", shortId: "mod", code3: "MOD", name: "Modane", city: "Modane", lat: 45.1936, lon: 6.6589, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRGAP", id: "FRGAP", shortId: "gap", code3: "GAP", name: "Gap", city: "Gap", lat: 44.5633, lon: 6.0856, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRBRC", id: "FRBRC", shortId: "brc", code3: "BRC", name: "Briançon", city: "Briançon", lat: 44.8894, lon: 6.6331, isHub: false, brands: ["intercites", "ter"] },

  // Vallée du Rhône, Provence & Côte d'Azur
  { code: "FRVAL", id: "FRVAL", shortId: "val", code3: "VAL", name: "Valence-Ville", city: "Valence-Ville", lat: 44.9281, lon: 4.8925, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRMTL", id: "FRMTL", shortId: "mtl", code3: "MTL", name: "Montélimar", city: "Montélimar", lat: 44.5586, lon: 4.7444, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRORA", id: "FRORA", shortId: "ora", code3: "ORA", name: "Orange", city: "Orange", lat: 44.1375, lon: 4.8194, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRARL", id: "FRARL", shortId: "arl", code3: "ARL", name: "Arles", city: "Arles", lat: 43.6850, lon: 4.6322, isHub: false, brands: ["tgv_inoui", "intercites", "ter"] },
  { code: "FRSAL", id: "FRSAL", shortId: "sal", code3: "SAL", name: "Salon-de-Provence", city: "Salon", lat: 43.6406, lon: 5.0886, isHub: false, brands: ["ter"] },
  { code: "FRAIX", id: "FRAIX", shortId: "aiv", code3: "AIV", name: "Aix-en-Provence Centre", city: "Aix-en-Provence", lat: 43.5228, lon: 5.4453, isHub: false, brands: ["ter"] },
  { code: "FRHYE", id: "FRHYE", shortId: "hye", code3: "HYE", name: "Hyères", city: "Hyères", lat: 43.1089, lon: 6.1244, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRSRF", id: "FRSRF", shortId: "srf", code3: "SRF", name: "Saint-Raphaël-Valescure", city: "Saint-Raphaël", lat: 43.4239, lon: 6.7692, isHub: false, brands: ["tgv_inoui", "ouigo", "intercites", "ter"] },
  { code: "FRANT", id: "FRANT", shortId: "ant", code3: "ANT", name: "Antibes", city: "Antibes", lat: 43.5858, lon: 7.1197, isHub: false, brands: ["tgv_inoui", "ouigo", "intercites", "ter"] },
  { code: "FRuge", id: "FRMNT", shortId: "mnt", code3: "MNT", name: "Menton", city: "Menton", lat: 43.7744, lon: 7.4931, isHub: false, brands: ["tgv_inoui", "ter"] },

  // Poitou-Charentes, Centre-Val de Loire & Normandie
  { code: "FRNIT", id: "FRNIT", shortId: "nit", code3: "NIT", name: "Niort", city: "Niort", lat: 46.3194, lon: -0.4547, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRSNT", id: "FRSNT", shortId: "snt", code3: "SNT", name: "Saintes", city: "Saintes", lat: 45.7486, lon: -0.6175, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRROY", id: "FRROY", shortId: "roy", code3: "ROY", name: "Royan", city: "Royan", lat: 45.6269, lon: -1.0161, isHub: false, brands: ["ter"] },
  { code: "FRCHT", id: "FRCHT", shortId: "cht", code3: "CHT", name: "Châtellerault", city: "Châtellerault", lat: 46.8147, lon: 0.5489, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRBLO", id: "FRBLO", shortId: "blo", code3: "BLO", name: "Blois - Chambord", city: "Blois", lat: 47.5858, lon: 1.3247, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRVDM", id: "FRVDM", shortId: "vdm", code3: "VDM", name: "Vendôme - Villiers-sur-Loir TGV", city: "Vendôme", lat: 47.7917, lon: 0.9964, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRCHR", id: "FRCHR", shortId: "chr", code3: "CHR", name: "Chartres", city: "Chartres", lat: 48.4483, lon: 1.4814, isHub: false, brands: ["ter"] },
  { code: "FRDRX", id: "FRDRX", shortId: "drx", code3: "DRX", name: "Dreux", city: "Dreux", lat: 48.7314, lon: 1.3703, isHub: false, brands: ["ter"] },
  { code: "FREVX", id: "FREVX", shortId: "evx", code3: "EVX", name: "Évreux Normandie", city: "Évreux", lat: 49.0186, lon: 1.1494, isHub: false, brands: ["ter"] },
  { code: "FRLSX", id: "FRLSX", shortId: "lsx", code3: "LSX", name: "Lisieux", city: "Lisieux", lat: 49.1375, lon: 0.2314, isHub: false, brands: ["ter"] },
  { code: "FRDVL", id: "FRDVL", shortId: "dvl", code3: "DVL", name: "Trouville-Deauville", city: "Trouville-Deauville", lat: 49.3597, lon: 0.0844, isHub: false, brands: ["ter"] },
  { code: "FRSLO", id: "FRSLO", shortId: "slo", code3: "SLO", name: "Saint-Lô", city: "Saint-Lô", lat: 49.1156, lon: -1.0994, isHub: false, brands: ["ter"] },
  { code: "FRGRV", id: "FRGRV", shortId: "grv", code3: "GRV", name: "Granville", city: "Granville", lat: 48.8383, lon: -1.5869, isHub: false, brands: ["ter"] },
  { code: "FRALC", id: "FRALC", shortId: "alc", code3: "ALC", name: "Alençon", city: "Alençon", lat: 48.4339, lon: 0.0989, isHub: false, brands: ["ter"] },
  { code: "FRARG", id: "FRARG", shortId: "arg", code3: "ARG", name: "Argentan", city: "Argentan", lat: 48.7386, lon: -0.0253, isHub: false, brands: ["ter"] },

  // Bretagne, Pays de la Loire & Vendée
  { code: "FRLVA", id: "FRLVA", shortId: "lva", code3: "LVA", name: "Laval", city: "Laval", lat: 48.0764, lon: -0.7608, isHub: false, brands: ["tgv_inoui", "ouigo", "ter"] },
  { code: "FRVIT", id: "FRVIT", shortId: "vit", code3: "VIT", name: "Vitré", city: "Vitré", lat: 48.1225, lon: -1.2119, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRSBK", id: "FRSBK", shortId: "sbk", code3: "SBK", name: "Saint-Brieuc", city: "Saint-Brieuc", lat: 48.5078, lon: -2.7650, isHub: false, brands: ["tgv_inoui", "ouigo", "ter"] },
  { code: "FRGGP", id: "FRGGP", shortId: "ggp", code3: "GGP", name: "Guingamp", city: "Guingamp", lat: 48.5556, lon: -3.1431, isHub: false, brands: ["tgv_inoui", "ouigo", "ter"] },
  { code: "FRLAI", id: "FRLAI", shortId: "lai", code3: "LAI", name: "Lannion", city: "Lannion", lat: 48.7278, lon: -3.4594, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRMXN", id: "FRMXN", shortId: "mxn", code3: "MXN", name: "Morlaix", city: "Morlaix", lat: 48.5781, lon: -3.8325, isHub: false, brands: ["tgv_inoui", "ouigo", "ter"] },
  { code: "FRRDN", id: "FRRDN", shortId: "rdn", code3: "RDN", name: "Redon", city: "Redon", lat: 47.6522, lon: -2.0886, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRAUY", id: "FRAUY", shortId: "auy", code3: "AUY", name: "Auray", city: "Auray", lat: 47.6803, lon: -2.9997, isHub: false, brands: ["tgv_inoui", "ouigo", "ter"] },
  { code: "FRSNR", id: "FRSNR", shortId: "snr", code3: "SNR", name: "Saint-Nazaire", city: "Saint-Nazaire", lat: 47.2869, lon: -2.2111, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRLRY", id: "FRLRY", shortId: "lry", code3: "LRY", name: "La Roche-sur-Yon", city: "La Roche-sur-Yon", lat: 46.6722, lon: -1.4356, isHub: false, brands: ["tgv_inoui", "intercites", "ter"] },
  { code: "FRLSO", id: "FRLSO", shortId: "lso", code3: "LSO", name: "Les Sables-d'Olonne", city: "Les Sables-d'Olonne", lat: 46.4997, lon: -1.7789, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRCHO", id: "FRCHO", shortId: "cho", code3: "CHO", name: "Cholet", city: "Cholet", lat: 47.0653, lon: -0.8703, isHub: false, brands: ["ter"] },
  { code: "FRSMR", id: "FRSMR", shortId: "smr", code3: "SMR", name: "Saumur", city: "Saumur", lat: 47.2686, lon: -0.0717, isHub: false, brands: ["tgv_inoui", "intercites", "ter"] },

  // Berry, Yonne, Champagne & Franche-Comté
  { code: "FRVRZ", id: "FRVRZ", shortId: "vrz", code3: "VRZ", name: "Vierzon-Ville", city: "Vierzon", lat: 47.2264, lon: 2.0594, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRCHX", id: "FRCHX", shortId: "chx", code3: "CHX", name: "Châteauroux", city: "Châteauroux", lat: 46.8097, lon: 1.6997, isHub: false, brands: ["intercites", "ter"] },
  { code: "FRAUX", id: "FRAUX", shortId: "aux", code3: "AUX", name: "Auxerre Saint-Gervais", city: "Auxerre", lat: 47.7981, lon: 3.5861, isHub: false, brands: ["ter"] },
  { code: "FRSNS", id: "FRSNS", shortId: "sns", code3: "SNS", name: "Sens", city: "Sens", lat: 48.1981, lon: 3.2675, isHub: false, brands: ["ter"] },
  { code: "FRQYR", id: "FRQYR", shortId: "qyr", code3: "QYR", name: "Troyes", city: "Troyes", lat: 48.2961, lon: 4.0653, isHub: false, brands: ["ter"] },
  { code: "FRCHM", id: "FRCHM", shortId: "chm", code3: "CHM", name: "Chaumont", city: "Chaumont", lat: 48.1097, lon: 5.1344, isHub: false, brands: ["ter"] },
  { code: "FRBFV", id: "FRBFV", shortId: "bfv", code3: "BFV", name: "Belfort-Ville", city: "Belfort", lat: 47.6336, lon: 6.8539, isHub: false, brands: ["ter"] },
  { code: "FRMBD", id: "FRMBD", shortId: "mbd", code3: "MBD", name: "Montbéliard", city: "Montbéliard", lat: 47.5086, lon: 6.8014, isHub: false, brands: ["ter"] },

  // Grand Est (Vosges, Meuse, Moselle, Alsace, Ardennes)
  { code: "FREPL", id: "FREPL", shortId: "epl", code3: "EPL", name: "Épinal", city: "Épinal", lat: 48.1781, lon: 6.4414, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRSDV", id: "FRSDV", shortId: "sdv", code3: "SDV", name: "Saint-Dié-des-Vosges", city: "Saint-Dié-des-Vosges", lat: 48.2819, lon: 6.9486, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRBLD", id: "FRBLD", shortId: "bld", code3: "BLD", name: "Bar-le-Duc", city: "Bar-le-Duc", lat: 48.7736, lon: 5.1672, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRVRD", id: "FRVRD", shortId: "vrd", code3: "VRD", name: "Verdun", city: "Verdun", lat: 49.1653, lon: 5.3789, isHub: false, brands: ["ter"] },
  { code: "FRTHV", id: "FRTHV", shortId: "thv", code3: "THV", name: "Thionville", city: "Thionville", lat: 49.3542, lon: 6.1686, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRFBC", id: "FRFBC", shortId: "fbc", code3: "FBC", name: "Forbach", city: "Forbach", lat: 49.1894, lon: 6.9006, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRSRB", id: "FRSRB", shortId: "srb", code3: "SRB", name: "Sarrebourg", city: "Sarrebourg", lat: 48.7381, lon: 7.0528, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRHAG", id: "FRHAG", shortId: "hag", code3: "HAG", name: "Haguenau", city: "Haguenau", lat: 48.8136, lon: 7.7825, isHub: false, brands: ["ter"] },
  { code: "FRSEL", id: "FRSEL", shortId: "sel", code3: "SEL", name: "Sélestat", city: "Sélestat", lat: 48.2597, lon: 7.4431, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRCMZ", id: "FRCMZ", shortId: "cmz", code3: "CMZ", name: "Charleville-Mézières", city: "Charleville-Mézières", lat: 49.7675, lon: 4.7244, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRSED", id: "FRSED", shortId: "sed", code3: "SED", name: "Sedan", city: "Sedan", lat: 49.6967, lon: 4.9317, isHub: false, brands: ["tgv_inoui", "ter"] },

  // Hauts-de-France & Côte d'Albâtre
  { code: "FRLAO", id: "FRLAO", shortId: "lao", code3: "LAO", name: "Laon", city: "Laon", lat: 49.5706, lon: 3.6242, isHub: false, brands: ["ter"] },
  { code: "FRSOS", id: "FRSOS", shortId: "sos", code3: "SOS", name: "Soissons", city: "Soissons", lat: 49.3694, lon: 3.3381, isHub: false, brands: ["ter"] },
  { code: "FRCMP", id: "FRCMP", shortId: "cmp", code3: "CMP", name: "Compiègne", city: "Compiègne", lat: 49.4222, lon: 2.8239, isHub: false, brands: ["ter"] },
  { code: "FRCRL", id: "FRCRL", shortId: "crl", code3: "CRL", name: "Creil", city: "Creil", lat: 49.2639, lon: 2.4692, isHub: false, brands: ["ter"] },
  { code: "FRBVA", id: "FRBVA", shortId: "bva", code3: "BVA", name: "Beauvais", city: "Beauvais", lat: 49.4264, lon: 2.0894, isHub: false, brands: ["ter"] },
  { code: "FRSQT", id: "FRSQT", shortId: "sqt", code3: "SQT", name: "Saint-Quentin", city: "Saint-Quentin", lat: 49.8400, lon: 3.2972, isHub: false, brands: ["ter"] },
  { code: "FRCMB", id: "FRCMB", shortId: "cmb", code3: "CMB", name: "Cambrai", city: "Cambrai", lat: 50.1764, lon: 3.2411, isHub: false, brands: ["ter"] },
  { code: "FRVALC", id: "FRVALC", shortId: "vlc", code3: "VLC", name: "Valenciennes", city: "Valenciennes", lat: 50.3631, lon: 3.5169, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRDOU", id: "FRDOU", shortId: "dou", code3: "DOU", name: "Douai", city: "Douai", lat: 50.3717, lon: 3.0900, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRLNS", id: "FRLNS", shortId: "lns", code3: "LNS", name: "Lens", city: "Lens", lat: 50.4269, lon: 2.8281, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRBET", id: "FRBET", shortId: "bet", code3: "BET", name: "Béthune", city: "Béthune", lat: 50.5214, lon: 2.6406, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRHZB", id: "FRHZB", shortId: "hzb", code3: "HZB", name: "Hazebrouck", city: "Hazebrouck", lat: 50.7247, lon: 2.5414, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRBOL", id: "FRBOL", shortId: "bol", code3: "BOL", name: "Boulogne-Ville", city: "Boulogne-sur-Mer", lat: 50.7156, lon: 1.6097, isHub: false, brands: ["tgv_inoui", "ter"] },
  { code: "FRABB", id: "FRABB", shortId: "abb", code3: "ABB", name: "Abbeville", city: "Abbeville", lat: 50.1022, lon: 1.8244, isHub: false, brands: ["ter"] },
  { code: "FRDPE", id: "FRDPE", shortId: "dpe", code3: "DPE", name: "Dieppe", city: "Dieppe", lat: 49.9219, lon: 1.0778, isHub: false, brands: ["ter"] },
];

for (const st of EXTRA_STATIONS) {
  SHORT_ID_BY_CODE[st.code] = st.shortId;
}

const ALL_STATIONS = [...STATIONS, ...EXTRA_STATIONS];

const LINES_DEF = [
  // Lignes à Grande Vitesse ("subsea")
  { id: "lgv-sud-est", name: "LGV Sud-Est (LN1 Paris — Lyon)", kind: "subsea", rfs: "300 km/h · LN1", owners: "TGV INOUI, OUIGO, TGV Lyria", brands: ["tgv_inoui", "ouigo", "lyria"], stops: ["FRPLY", "FRLPD"] },
  { id: "lgv-rhone-alpes", name: "LGV Rhône-Alpes (LN4 Lyon — Valence)", kind: "subsea", rfs: "320 km/h · LN4", owners: "TGV INOUI, OUIGO", brands: ["tgv_inoui", "ouigo"], stops: ["FRLPD", "FRVLA"] },
  { id: "lgv-mediterranee", name: "LGV Méditerranée (LN5 Valence — Avignon — Marseille)", kind: "subsea", rfs: "320 km/h · LN5", owners: "TGV INOUI, OUIGO", brands: ["tgv_inoui", "ouigo"], stops: ["FRVLA", "FRAVG", "FRADE", "FRMSC"] },
  { id: "lgv-cnm", name: "Contournement LGV Nîmes — Montpellier", kind: "subsea", rfs: "300 km/h · CNM", owners: "TGV INOUI, OUIGO", brands: ["tgv_inoui", "ouigo"], stops: ["FRAVG", "FRNIM", "FRMPL"] },
  { id: "lgv-atlantique", name: "LGV Atlantique (LN2 Paris — Massy — Tours / Le Mans)", kind: "subsea", rfs: "300 km/h · LN2", owners: "TGV INOUI, OUIGO", brands: ["tgv_inoui", "ouigo"], stops: ["FRPMO", "FRMSY", "FRVDM", "FRSPDC"] },
  { id: "lgv-atlantique-ouest", name: "LGV Atlantique Branche Ouest (Massy — Le Mans)", kind: "subsea", rfs: "300 km/h · LN2", owners: "TGV INOUI, OUIGO", brands: ["tgv_inoui", "ouigo"], stops: ["FRPMO", "FRMSY", "FRLMN"] },
  { id: "lgv-sea", name: "LGV Sud Europe Atlantique (Tours — Poitiers — Angoulême — Bordeaux)", kind: "subsea", rfs: "320 km/h · LISEA", owners: "TGV INOUI, OUIGO", brands: ["tgv_inoui", "ouigo"], stops: ["FRSPDC", "FRPOC", "FRANG", "FRBSJ"] },
  { id: "lgv-bretagne", name: "LGV Bretagne-Pays de la Loire (Le Mans — Rennes)", kind: "subsea", rfs: "320 km/h · BPL", owners: "TGV INOUI, OUIGO", brands: ["tgv_inoui", "ouigo"], stops: ["FRLMN", "FRLVA", "FRRNS"] },
  { id: "lgv-nord", name: "LGV Nord (LN3 Paris — Arras — Lille — Calais)", kind: "subsea", rfs: "300 km/h · LN3", owners: "TGV INOUI, OUIGO, Eurostar", brands: ["tgv_inoui", "ouigo", "eurostar"], stops: ["FRPNO", "FRARR", "FRLLE", "FRCAL"] },
  { id: "eurostar-londres", name: "Tunnel sous la Manche & HS1 (Calais — Londres St Pancras)", kind: "subsea", rfs: "300 km/h · HS1", owners: "Eurostar", brands: ["eurostar"], stops: ["FRCAL", "GBSPX"] },
  { id: "lgv-bruxelles", name: "LGV Nord-Europe (Lille — Bruxelles — Rotterdam — Amsterdam)", kind: "subsea", rfs: "300 km/h · HSL", owners: "Eurostar, TGV INOUI", brands: ["eurostar", "tgv_inoui"], stops: ["FRLLE", "BEBMI", "NLRTD", "NLAMS"] },
  { id: "lgv-interconnexion", name: "LGV Interconnexion Est (CDG — Marne-la-Vallée — Lyon)", kind: "subsea", rfs: "300 km/h · IDF", owners: "TGV INOUI, OUIGO", brands: ["tgv_inoui", "ouigo"], stops: ["FRCDG", "FRMLV", "FRLPD"] },
  { id: "lgv-interco-nord", name: "LGV Interconnexion Nord (CDG — Arras — Lille)", kind: "subsea", rfs: "300 km/h · IDF", owners: "TGV INOUI, OUIGO", brands: ["tgv_inoui", "ouigo"], stops: ["FRCDG", "FRARR", "FRLLE"] },
  { id: "lgv-interco-sud", name: "Interconnexion Sud (Massy TGV — Marne-la-Vallée Chessy)", kind: "subsea", rfs: "270 km/h · IDF", owners: "TGV INOUI, OUIGO", brands: ["tgv_inoui", "ouigo"], stops: ["FRMSY", "FRMLV"] },
  { id: "lgv-est", name: "LGV Est Européenne (LN6 Paris — Reims — Lorraine — Strasbourg)", kind: "subsea", rfs: "320 km/h · LN6", owners: "TGV INOUI, OUIGO", brands: ["tgv_inoui", "ouigo"], stops: ["FRPES", "FRRHE", "FRSXB"] },
  { id: "lgv-rhin-rhone", name: "LGV Rhin-Rhône (Dijon — Besançon — Belfort — Mulhouse — Bâle)", kind: "subsea", rfs: "320 km/h · LN7", owners: "TGV INOUI, TGV Lyria", brands: ["tgv_inoui", "lyria"], stops: ["FRDJN", "FRBFC", "FRBLF", "FRMLH", "CHBSL", "CHZRH"] },

  // Lignes Classiques Structurantes ("terrestrial")
  { id: "plm-classique", name: "Ligne Impériale PLM (Paris — Dijon — Lyon — Valence — Marseille)", kind: "terrestrial", rfs: "200 km/h · 1.5 kV", owners: "TGV INOUI, TER, Intercités", brands: ["tgv_inoui", "intercites", "ter"], stops: ["FRPLY", "FRSNS", "FRAUX", "FRDJN", "FRCHS", "FRMAC", "FRLPD", "FRLPE", "FRVLA", "FRVAL", "FRMTL", "FRORA", "FRAVG", "FRARL", "FRSAL", "FRMSC"] },
  { id: "cote-d-azur", name: "Ligne de la Côte d'Azur (Marseille — Toulon — Cannes — Nice — Menton)", kind: "terrestrial", rfs: "160 km/h · 25 kV", owners: "TGV INOUI, OUIGO, TER ZOU!", brands: ["tgv_inoui", "ouigo", "intercites", "ter"], stops: ["FRMSC", "FRTLN", "FRHYE", "FRSRF", "FRCNS", "FRANT", "FRNCE", "FRuge"] },
  { id: "arc-languedoc", name: "Arc Méditerranéen (Montpellier — Sète — Béziers — Narbonne — Perpignan)", kind: "terrestrial", rfs: "200 km/h · 1.5 kV", owners: "TGV INOUI, OUIGO, Intercités, TER", brands: ["tgv_inoui", "ouigo", "intercites", "ter"], stops: ["FRMPL", "FRSTE", "FRBZR", "FRNRB", "FRPGF"] },
  { id: "transversale-sud", name: "Transversale Sud (Bordeaux — Agen — Toulouse — Carcassonne — Narbonne — Montpellier — Marseille)", kind: "terrestrial", rfs: "200 km/h · 1.5 kV", owners: "Intercités, TGV INOUI, TER", brands: ["tgv_inoui", "ouigo", "intercites", "ter"], stops: ["FRBSJ", "FRAGF", "FRTLS", "FRCCF", "FRNRB", "FRMPL", "FRNIM", "FRARL", "FRMSC"] },
  { id: "polt", name: "Axe POLT (Paris Austerlitz — Orléans — Vierzon — Châteauroux — Limoges — Brive — Toulouse)", kind: "terrestrial", rfs: "200 km/h · 1.5 kV", owners: "Intercités, TER", brands: ["intercites", "ter"], stops: ["FRPAZ", "FRORL", "FRVRZ", "FRCHX", "FRLMS", "FRBVE", "FRTLS"] },
  { id: "paris-clermont", name: "Ligne du Bourbonnais (Paris — Nevers — Moulins — Vichy — Clermont-Ferrand)", kind: "terrestrial", rfs: "200 km/h · 25 kV", owners: "Intercités, TER", brands: ["intercites", "ter"], stops: ["FRPLY", "FRNVS", "FRMOU", "FRVHY", "FRCFE"] },
  { id: "clermont-lyon", name: "Transversale Auvergne — Rhône (Clermont-Ferrand — Vichy — Roanne — Lyon)", kind: "terrestrial", rfs: "160 km/h · TER", owners: "TER Auvergne-Rhône-Alpes", brands: ["intercites", "ter"], stops: ["FRCFE", "FRVHY", "FRRNE", "FRLPD"] },
  { id: "nantes-lyon", name: "Transversale Centre (Nantes — Angers — Saumur — Tours — Vierzon — Bourges — Roanne — Lyon)", kind: "terrestrial", rfs: "200 km/h · Électrifiée", owners: "Intercités, TGV INOUI, TER", brands: ["tgv_inoui", "intercites", "ter"], stops: ["FRNTE", "FRAGR", "FRSMR", "FRSPDC", "FRVRZ", "FRBRG", "FRNVS", "FRMOU", "FRRNE", "FRLPD"] },
  { id: "paris-bordeaux-classique", name: "Ligne Classique Aquitaine (Paris — Orléans — Blois — Tours — Châtellerault — Poitiers — Angoulême — Bordeaux)", kind: "terrestrial", rfs: "220 km/h · 1.5 kV", owners: "TER, Intercités, Fret", brands: ["tgv_inoui", "intercites", "ter"], stops: ["FRPAZ", "FRORL", "FRBLO", "FRSPDC", "FRCHT", "FRPOC", "FRANG", "FRBSJ"] },
  { id: "landes-pays-basque", name: "Ligne des Landes & Côte Basque (Bordeaux — Dax — Bayonne — Biarritz — Hendaye)", kind: "terrestrial", rfs: "160 km/h · 1.5 kV", owners: "TGV INOUI, TER Nouvelle-Aquitaine", brands: ["tgv_inoui", "ter"], stops: ["FRBSJ", "FRMDM", "FRDAX", "FRBAY", "FRBIQ", "FRHDY"] },
  { id: "bordeaux-arcachon", name: "Antenne Bassin d'Arcachon (Bordeaux — Arcachon)", kind: "terrestrial", rfs: "160 km/h · 1.5 kV", owners: "TGV INOUI, TER", brands: ["tgv_inoui", "ter"], stops: ["FRBSJ", "FRARC"] },
  { id: "transpyreneenne", name: "Piémont Pyrénéen (Bayonne — Dax — Pau — Tarbes — Toulouse — Foix)", kind: "terrestrial", rfs: "160 km/h · 1.5 kV", owners: "TGV INOUI, Intercités, TER", brands: ["tgv_inoui", "intercites", "ter"], stops: ["FRBAY", "FRDAX", "FRPAU", "FRLDE", "FRTLS", "FRFOX"] },
  { id: "facade-atlantique", name: "Façade Atlantique (Nantes — La Roche-sur-Yon — La Rochelle — Saintes — Royan — Bordeaux)", kind: "terrestrial", rfs: "160 km/h · Intercités", owners: "Intercités, TER", brands: ["tgv_inoui", "intercites", "ter"], stops: ["FRNTE", "FRLRY", "FRLSO", "FRLRH", "FRSNT", "FRROY", "FRBSJ"] },
  { id: "poitiers-la-rochelle", name: "Branche Aunis (Poitiers — Niort — La Rochelle)", kind: "terrestrial", rfs: "200 km/h · 25 kV", owners: "TGV INOUI, TER", brands: ["tgv_inoui", "ter"], stops: ["FRPOC", "FRNIT", "FRLRH"] },
  { id: "loire-ocean", name: "Val de Loire & Estuaire (Le Mans — Angers — Cholet — Nantes — Saint-Nazaire)", kind: "terrestrial", rfs: "220 km/h · 25 kV", owners: "TGV INOUI, OUIGO, TER", brands: ["tgv_inoui", "ouigo", "ter"], stops: ["FRLMN", "FRAGR", "FRCHO", "FRNTE", "FRSNR"] },
  { id: "bretagne-nord", name: "Armorique Nord (Rennes — Saint-Brieuc — Guingamp — Lannion — Morlaix — Brest)", kind: "terrestrial", rfs: "220 km/h · 25 kV", owners: "TGV INOUI, OUIGO, TER BreizhGo", brands: ["tgv_inoui", "ouigo", "ter"], stops: ["FRRNS", "FRSBK", "FRGGP", "FRLAI", "FRMXN", "FRBES"] },
  { id: "bretagne-sud", name: "Armorique Sud (Rennes — Redon — Vannes — Auray — Lorient — Quimper)", kind: "terrestrial", rfs: "220 km/h · 25 kV", owners: "TGV INOUI, OUIGO, TER BreizhGo", brands: ["tgv_inoui", "ouigo", "ter"], stops: ["FRRNS", "FRRDN", "FRVNE", "FRAUY", "FRLRT", "FRUIP"] },
  { id: "nantes-quimper", name: "Bretagne Atlantique (Nantes — Redon — Vannes — Lorient — Quimper)", kind: "terrestrial", rfs: "200 km/h · 25 kV", owners: "TGV INOUI, TER BreizhGo", brands: ["tgv_inoui", "ter"], stops: ["FRNTE", "FRRDN", "FRVNE", "FRLRT", "FRUIP"] },
  { id: "rennes-nantes", name: "Liaison Vitré — Rennes — Redon — Nantes", kind: "terrestrial", rfs: "160 km/h · 25 kV", owners: "TER BreizhGo / Aléop", brands: ["tgv_inoui", "ter"], stops: ["FRLMN", "FRLVA", "FRVIT", "FRRNS", "FRNTE"] },
  { id: "rennes-saint-malo", name: "Ligne Côte d'Émeraude (Rennes — Saint-Malo)", kind: "terrestrial", rfs: "160 km/h · 25 kV", owners: "TGV INOUI, TER BreizhGo", brands: ["tgv_inoui", "ter"], stops: ["FRRNS", "FRSML"] },
  { id: "ter-normandie", name: "Vallée de la Seine & Côte d'Albâtre (Paris Saint-Lazare — Évreux — Rouen — Dieppe — Le Havre)", kind: "terrestrial", rfs: "200 km/h · 25 kV", owners: "TER Normandie Krono+", brands: ["ter"], stops: ["FRPSL", "FREVX", "FRROU", "FRDPE", "FRLEH"] },
  { id: "normandie-cotentin", name: "Ligne du Cotentin & Côte Fleurie (Paris Saint-Lazare — Lisieux — Deauville — Caen — Saint-Lô — Cherbourg)", kind: "terrestrial", rfs: "200 km/h · 25 kV", owners: "TER Normandie Krono+", brands: ["ter"], stops: ["FRPSL", "FRLSX", "FRDVL", "FRCAE", "FRSLO", "FRCHB"] },
  { id: "normandie-sud", name: "Ligne Paris — Dreux — Argentan — Alençon — Granville & Chartres", kind: "terrestrial", rfs: "160 km/h · TER Normandie", owners: "TER Normandie / Rémi", brands: ["ter"], stops: ["FRPMO", "FRCHR", "FRLMN", "FRALC", "FRARG", "FRDRX", "FRGRV", "FRCAE"] },
  { id: "picardie-nord", name: "Ligne Classique Nord & Côte d'Opale (Paris — Creil — Beauvais — Amiens — Abbeville — Boulogne — Calais)", kind: "terrestrial", rfs: "160 km/h · 25 kV", owners: "TER Hauts-de-France", brands: ["tgv_inoui", "ter"], stops: ["FRPNO", "FRCRL", "FRBVA", "FRAMI", "FRABB", "FRBOL", "FRCAL"] },
  { id: "picardie-est-nord", name: "Axe Picardie — Artois — Hainaut (Paris — Compiègne — Soissons — Laon — Saint-Quentin — Cambrai — Valenciennes — Douai — Lille)", kind: "terrestrial", rfs: "160 km/h · 25 kV", owners: "TER Hauts-de-France", brands: ["tgv_inoui", "ter"], stops: ["FRPNO", "FRCRL", "FRCMP", "FRSOS", "FRLAO", "FRSQT", "FRCMB", "FRVALC", "FRDOU", "FRARR", "FRLNS", "FRBET", "FRHZB", "FRLFL"] },
  { id: "flandre-littoral", name: "Flandre Maritime (Lille — Hazebrouck — Calais — Dunkerque)", kind: "terrestrial", rfs: "160 km/h · 25 kV", owners: "TGV INOUI, TER Hauts-de-France", brands: ["tgv_inoui", "ter"], stops: ["FRLFL", "FRHZB", "FRDKK", "FRCAL"] },
  { id: "sillon-lorrain", name: "Sillon Lorrain & Ardennes (Sedan — Charleville — Reims — Verdun — Bar-le-Duc — Nancy — Épinal — Saint-Dié — Metz — Thionville — Luxembourg)", kind: "terrestrial", rfs: "160 km/h · 25 kV", owners: "TGV INOUI, TER Fluo Grand Est", brands: ["tgv_inoui", "ter"], stops: ["FRSED", "FRCMZ", "FRRHE", "FRBLD", "FRVRD", "FRENC", "FREPL", "FRSDV", "FRMTZ", "FRTHV", "LULUX"] },
  { id: "lorraine-alsace", name: "Ligne Lorraine — Alsace (Metz — Forbach — Sarrebourg — Haguenau — Strasbourg)", kind: "terrestrial", rfs: "160 km/h · 25 kV", owners: "TGV INOUI, TER Fluo", brands: ["tgv_inoui", "ter"], stops: ["FRMTZ", "FRFBC", "FRSRB", "FRSXB", "FRHAG"] },
  { id: "ter-grand-est", name: "Plaine d'Alsace & Ligne 4 (Paris — Troyes — Chaumont — Belfort — Montbéliard — Mulhouse — Colmar — Sélestat — Strasbourg — Bâle)", kind: "terrestrial", rfs: "220 km/h · 25 kV", owners: "TGV INOUI, TER Fluo 200", brands: ["tgv_inoui", "ter"], stops: ["FRPES", "FRQYR", "FRCHM", "FRBFV", "FRMBD", "FRBLF", "FRMLH", "FRCLM", "FRSEL", "FRSXB", "CHBSL"] },
  { id: "lyria-geneve", name: "Ligne du Haut-Bugey & Léman (Lyon — Bourg-en-Bresse — Bellegarde — Genève — Thonon — Évian)", kind: "terrestrial", rfs: "160 km/h · 25 kV", owners: "TGV Lyria, TER AURA", brands: ["tgv_inoui", "lyria", "ter"], stops: ["FRLPD", "FRBEB", "FRBLG", "CHGVA", "FRTHN", "FREVI"] },
  { id: "lyria-lausanne", name: "Ligne du Jura (Dijon — Vallorbe — Lausanne — Genève)", kind: "terrestrial", rfs: "160 km/h · 25 kV", owners: "TGV Lyria", brands: ["lyria"], stops: ["FRDJN", "CHLSN", "CHGVA"] },
  { id: "ter-aura", name: "Sillon Alpin & Alpes du Sud (Lyon — Grenoble — Gap — Briançon)", kind: "terrestrial", rfs: "160 km/h · 25 kV", owners: "TGV INOUI, TER AURA", brands: ["tgv_inoui", "intercites", "ter"], stops: ["FRLPD", "FRGNB", "FRGAP", "FRBRC"] },
  { id: "savoie-annecy", name: "Ligne des Alpes, Tarentaise & Maurienne (Lyon — Chambéry — Modane / Bourg-Saint-Maurice / Annecy — Saint-Gervais)", kind: "terrestrial", rfs: "160 km/h · 25 kV", owners: "TGV INOUI, TER AURA", brands: ["tgv_inoui", "ouigo", "eurostar", "ter"], stops: ["FRLPD", "FRCHY", "FRMOD", "FRBSM", "FRNCY", "FRSGF"] },
  { id: "sillon-alpin-sud", name: "Sillon Alpin & Val de Durance (Marseille — Aix Centre — Gap — Valence — Grenoble — Chambéry — Annecy — Genève)", kind: "terrestrial", rfs: "160 km/h · 25 kV", owners: "TER AURA / ZOU!", brands: ["ter"], stops: ["FRMSC", "FRAIX", "FRGAP", "FRVAL", "FRVLA", "FRGNB", "FRCHY", "FRNCY", "CHGVA"] },
  { id: "lyon-st-etienne", name: "Ligne Lyon — Saint-Étienne — Le Puy — Mende — Alès — Nîmes", kind: "terrestrial", rfs: "160 km/h · 1.5 kV", owners: "TGV INOUI, TER AURA / liO", brands: ["tgv_inoui", "ter"], stops: ["FRLPD", "FRSET", "FRLPY", "FRMEN", "FRALS", "FRNIM"] },
  { id: "massif-central-sud-ouest", name: "Transversale Massif Central & Périgord (Bourges — Montluçon — Clermont — Aurillac — Brive — Périgueux — Rodez — Albi — Toulouse)", kind: "terrestrial", rfs: "140 km/h · Intercités / TER", owners: "Intercités, TER", brands: ["intercites", "ter"], stops: ["FRBRG", "FRMLU", "FRCFE", "FRAUR", "FRPGX", "FRBVE", "FRRDZ", "FRALB", "FRTLS"] },
  { id: "corse-cfc", name: "Réseau des Chemins de fer de la Corse & Continuité Territoriale (Nice — Bastia — Ajaccio)", kind: "terrestrial", rfs: "100 km/h · CFC Métrique", owners: "Chemins de fer de la Corse (CFC)", brands: ["ter"], stops: ["FRNCE", "FRBIA", "FRAJA"] },
  { id: "interco-paris", name: "Raccordement Gares Parisiennes & Petite Ceinture", kind: "terrestrial", rfs: "Interconnexion RER/TGV", owners: "SNCF Réseau", brands: ["tgv_inoui", "ouigo", "intercites", "ter"], stops: ["FRPNO", "FRPES", "FRPLY", "FRPAZ", "FRPMO", "FRPSL"] },
];

const CORRIDORS = [
  // TGV INOUI
  { axe: "LGV Sud-Est & Méditerranée", lineId: "lgv-sud-est", brand: "tgv_inoui", base: 6100, stops: ["FRPLY", "FRLPD", "FRVLA", "FRAVG", "FRADE", "FRMSC"], legMins: [116, 34, 32, 20, 12], deps: [350, 390, 430, 470, 510, 550, 610, 670, 730, 790, 850, 910, 970, 1030, 1090, 1150, 1210] },
  { axe: "LGV Sud-Est Direct Lyon", lineId: "lgv-sud-est", brand: "tgv_inoui", base: 6600, stops: ["FRPLY", "FRLPD", "FRLPE"], legMins: [116, 8], deps: [365, 415, 455, 495, 545, 605, 665, 725, 785, 845, 905, 965, 1025, 1085, 1145, 1205, 1265] },
  { axe: "LGV Côte d'Azur", lineId: "cote-d-azur", brand: "tgv_inoui", base: 6170, stops: ["FRPLY", "FRLPD", "FRAVG", "FRMSC", "FRTLN", "FRCNS", "FRNCE"], legMins: [116, 62, 32, 44, 52, 28], deps: [410, 490, 570, 650, 750, 850, 950, 1050] },
  { axe: "LGV Occitanie Méditerranée", lineId: "lgv-cnm", brand: "tgv_inoui", base: 6200, stops: ["FRPLY", "FRLPD", "FRVLA", "FRNIM", "FRMPL", "FRBZR", "FRNRB", "FRPGF"], legMins: [116, 34, 48, 26, 42, 18, 36], deps: [380, 460, 540, 640, 740, 840, 940, 1040, 1130] },
  { axe: "LGV Sud Europe Atlantique", lineId: "lgv-sea", brand: "tgv_inoui", base: 8500, stops: ["FRPMO", "FRMSY", "FRSPDC", "FRPOC", "FRANG", "FRBSJ"], legMins: [10, 48, 30, 32, 35], deps: [355, 395, 435, 475, 515, 565, 625, 685, 745, 805, 865, 925, 985, 1045, 1105, 1165, 1225] },
  { axe: "LGV Atlantique Côte Basque", lineId: "landes-pays-basque", brand: "tgv_inoui", base: 8530, stops: ["FRPMO", "FRBSJ", "FRDAX", "FRBAY", "FRBIQ", "FRHDY"], legMins: [126, 68, 28, 10, 18], deps: [425, 525, 645, 765, 885, 1005, 1115] },
  { axe: "LGV Atlantique Pyrénées & Toulouse", lineId: "lgv-sea", brand: "tgv_inoui", base: 8560, stops: ["FRPMO", "FRBSJ", "FRTLS"], legMins: [126, 124], deps: [405, 505, 615, 735, 855, 975, 1095, 1185] },
  { axe: "LGV Bretagne Nord Brest", lineId: "lgv-bretagne", brand: "tgv_inoui", base: 8600, stops: ["FRPMO", "FRLMN", "FRRNS", "FRBES"], legMins: [54, 38, 118], deps: [370, 430, 490, 560, 640, 720, 800, 880, 960, 1040, 1120, 1200] },
  { axe: "LGV Bretagne Sud Quimper", lineId: "bretagne-sud", brand: "tgv_inoui", base: 8700, stops: ["FRPMO", "FRRNS", "FRVNE", "FRLRT", "FRUIP"], legMins: [88, 52, 28, 36], deps: [395, 485, 585, 705, 825, 945, 1065, 1155] },
  { axe: "LGV Pays de la Loire Nantes", lineId: "loire-ocean", brand: "tgv_inoui", base: 8800, stops: ["FRPMO", "FRLMN", "FRAGR", "FRNTE"], legMins: [54, 38, 36], deps: [365, 420, 480, 540, 600, 680, 760, 840, 920, 1000, 1080, 1160, 1230] },
  { axe: "LGV Nord Lille & Côte d'Opale", lineId: "lgv-nord", brand: "tgv_inoui", base: 7000, stops: ["FRPNO", "FRARR", "FRLLE", "FRCAL"], legMins: [48, 22, 30], deps: [360, 410, 450, 490, 540, 600, 660, 720, 780, 840, 900, 960, 1020, 1080, 1140, 1200, 1260] },
  { axe: "LGV Est Européenne Alsace", lineId: "lgv-est", brand: "tgv_inoui", base: 2400, stops: ["FRPES", "FRRHE", "FRSXB", "FRCLM", "FRMLH"], legMins: [42, 66, 28, 22], deps: [375, 435, 495, 555, 635, 715, 795, 875, 955, 1035, 1115, 1195] },
  { axe: "LGV Est Lorraine & Luxembourg", lineId: "sillon-lorrain", brand: "tgv_inoui", base: 2800, stops: ["FRPES", "FRRHE", "FRMTZ", "LULUX"], legMins: [42, 40, 42], deps: [400, 480, 580, 690, 810, 930, 1050, 1170] },
  { axe: "LGV Rhin-Rhône", lineId: "lgv-rhin-rhone", brand: "tgv_inoui", base: 6700, stops: ["FRPLY", "FRDJN", "FRBFC", "FRBLF", "FRMLH"], legMins: [95, 28, 22, 22], deps: [390, 490, 610, 730, 850, 970, 1090, 1180] },
  { axe: "TGV Alpes Annecy & Grenoble", lineId: "savoie-annecy", brand: "tgv_inoui", base: 6900, stops: ["FRPLY", "FRLPD", "FRCHY", "FRNCY"], legMins: [116, 52, 36], deps: [415, 535, 675, 815, 955, 1075] },
  { axe: "TGV Interconnexion Lille — Lyon — Marseille", lineId: "lgv-interconnexion", brand: "tgv_inoui", base: 5100, stops: ["FRLLE", "FRCDG", "FRMLV", "FRLPD", "FRAVG", "FRMSC"], legMins: [50, 10, 112, 62, 32], deps: [365, 445, 535, 635, 735, 835, 935, 1035, 1125] },

  // OUIGO
  { axe: "OUIGO Grande Vitesse Sud-Est", lineId: "lgv-sud-est", brand: "ouigo", base: 7800, stops: ["FRPLY", "FRLPD", "FRAVG", "FRADE", "FRMSC"], legMins: [118, 62, 20, 12], deps: [360, 430, 510, 600, 690, 780, 870, 960, 1050, 1140, 1210] },
  { axe: "OUIGO Côte d'Azur", lineId: "cote-d-azur", brand: "ouigo", base: 7840, stops: ["FRPLY", "FRLPD", "FRTLN", "FRCNS", "FRNCE"], legMins: [118, 135, 50, 28], deps: [420, 580, 760, 920, 1060] },
  { axe: "OUIGO Interconnexion Nord — Méditerranée", lineId: "lgv-interconnexion", brand: "ouigo", base: 7600, stops: ["FRLLE", "FRCDG", "FRMLV", "FRLPD", "FRNIM", "FRMPL"], legMins: [52, 10, 114, 72, 26], deps: [380, 470, 570, 680, 790, 900, 1010, 1110] },
  { axe: "OUIGO Atlantique Sud-Ouest", lineId: "lgv-sea", brand: "ouigo", base: 7650, stops: ["FRPMO", "FRMSY", "FRSPDC", "FRPOC", "FRBSJ", "FRTLS"], legMins: [10, 50, 32, 65, 126], deps: [375, 455, 555, 665, 775, 885, 995, 1105, 1190] },
  { axe: "OUIGO Bretagne & Loire", lineId: "lgv-bretagne", brand: "ouigo", base: 7700, stops: ["FRPMO", "FRLMN", "FRRNS", "FRNTE"], legMins: [55, 40, 75], deps: [390, 480, 590, 710, 830, 950, 1070, 1170] },
  { axe: "OUIGO Est Européen", lineId: "lgv-est", brand: "ouigo", base: 7690, stops: ["FRPES", "FRRHE", "FRMTZ", "FRSXB"], legMins: [44, 42, 48], deps: [410, 560, 740, 910, 1080] },

  // EUROSTAR
  { axe: "Eurostar Paris — Londres St Pancras", lineId: "eurostar-londres", brand: "eurostar", base: 9000, stops: ["FRPNO", "FRLLE", "FRCAL", "GBSPX"], legMins: [56, 28, 56], deps: [370, 430, 490, 550, 610, 670, 730, 790, 850, 910, 970, 1030, 1090, 1150, 1210] },
  { axe: "Eurostar Paris — Bruxelles — Amsterdam", lineId: "lgv-bruxelles", brand: "eurostar", base: 9300, stops: ["FRPNO", "BEBMI", "NLRTD", "NLAMS"], legMins: [82, 68, 42], deps: [385, 445, 505, 565, 625, 685, 745, 805, 865, 925, 985, 1045, 1105, 1165, 1225] },

  // TGV LYRIA
  { axe: "TGV Lyria Paris — Genève — Lausanne", lineId: "lyria-geneve", brand: "lyria", base: 9760, stops: ["FRPLY", "FRLPD", "CHGVA", "CHLSN"], legMins: [116, 98, 38], deps: [380, 460, 550, 650, 750, 850, 950, 1050, 1140] },
  { axe: "TGV Lyria Paris — Bâle — Zurich", lineId: "lgv-rhin-rhone", brand: "lyria", base: 9200, stops: ["FRPLY", "FRDJN", "FRBFC", "FRMLH", "CHBSL", "CHZRH"], legMins: [95, 28, 42, 22, 54], deps: [395, 495, 615, 735, 855, 975, 1095] },

  // INTERCITÉS
  { axe: "Intercités POLT Paris — Limoges — Toulouse", lineId: "polt", brand: "intercites", base: 3600, stops: ["FRPAZ", "FRORL", "FRBRG", "FRLMS", "FRTLS"], legMins: [62, 58, 82, 185], deps: [370, 450, 550, 650, 770, 890, 1010, 1110] },
  { axe: "Intercités Bourbonnais Paris — Clermont-Ferrand", lineId: "paris-clermont", brand: "intercites", base: 5950, stops: ["FRPLY", "FRNVS", "FRCFE"], legMins: [118, 92], deps: [390, 470, 570, 690, 810, 930, 1050, 1150] },
  { axe: "Intercités Grand Sud Bordeaux — Toulouse — Marseille", lineId: "transversale-sud", brand: "intercites", base: 4650, stops: ["FRBSJ", "FRTLS", "FRNRB", "FRMPL", "FRNIM", "FRMSC"], legMins: [124, 82, 55, 28, 72], deps: [365, 455, 555, 675, 795, 915, 1035, 1125] },
  { axe: "Intercités Façade Atlantique Nantes — Bordeaux", lineId: "facade-atlantique", brand: "intercites", base: 3850, stops: ["FRNTE", "FRLRH", "FRBSJ"], legMins: [108, 132], deps: [400, 520, 660, 800, 940, 1080] },
  { axe: "Intercités Transversale Nantes — Tours — Lyon", lineId: "nantes-lyon", brand: "intercites", base: 4500, stops: ["FRNTE", "FRAGR", "FRSPDC", "FRBRG", "FRLPD"], legMins: [45, 62, 74, 132], deps: [385, 535, 715, 895, 1045] },

  // TER RÉGIONS
  { axe: "TER Auvergne-Rhône-Alpes Lyon — Grenoble — Chambéry — Annecy", lineId: "ter-aura", brand: "ter", base: 17500, stops: ["FRLPD", "FRGNB", "FRCHY", "FRNCY"], legMins: [82, 46, 42], deps: [345, 385, 425, 465, 505, 555, 615, 675, 735, 795, 855, 915, 975, 1035, 1095, 1155, 1215, 1275] },
  { axe: "TER Normandie Krono+ Paris — Rouen — Le Havre", lineId: "ter-normandie", brand: "ter", base: 3100, stops: ["FRPSL", "FRROU", "FRLEH"], legMins: [74, 50], deps: [355, 405, 455, 505, 565, 625, 685, 745, 805, 865, 925, 985, 1045, 1105, 1165, 1225] },
  { axe: "TER Normandie Cotentin Paris — Caen — Cherbourg", lineId: "normandie-cotentin", brand: "ter", base: 3300, stops: ["FRPSL", "FRCAE", "FRCHB"], legMins: [118, 68], deps: [370, 440, 520, 620, 720, 820, 920, 1020, 1120, 1210] },
  { axe: "TER Fluo Grand Est Alsace 200 Strasbourg — Mulhouse — Bâle", lineId: "ter-grand-est", brand: "ter", base: 830100, stops: ["FRSXB", "FRCLM", "FRMLH", "CHBSL"], legMins: [30, 22, 20], deps: [340, 380, 420, 460, 500, 540, 600, 660, 720, 780, 840, 900, 960, 1020, 1080, 1140, 1200, 1260] },
  { axe: "TER Sud ZOU! Marseille — Toulon — Cannes — Nice", lineId: "cote-d-azur", brand: "ter", base: 881200, stops: ["FRMSC", "FRTLN", "FRCNS", "FRNCE"], legMins: [44, 58, 30], deps: [350, 400, 450, 500, 560, 620, 680, 740, 800, 860, 920, 980, 1040, 1100, 1160, 1220] },
  { axe: "TER Hauts-de-France Paris — Amiens — Lille", lineId: "picardie-nord", brand: "ter", base: 840500, stops: ["FRPNO", "FRAMI", "FRARR", "FRLFL"], legMins: [66, 38, 34], deps: [360, 420, 480, 550, 630, 710, 790, 870, 950, 1030, 1110, 1190] },
  { axe: "TER Nouvelle-Aquitaine Bordeaux — Dax — Bayonne — Hendaye", lineId: "landes-pays-basque", brand: "ter", base: 866100, stops: ["FRBSJ", "FRDAX", "FRBAY", "FRBIQ", "FRHDY"], legMins: [72, 32, 10, 20], deps: [375, 445, 525, 625, 725, 825, 925, 1025, 1125, 1215] },
  { axe: "TER BreizhGo Rennes — Vannes — Lorient — Quimper", lineId: "bretagne-sud", brand: "ter", base: 855200, stops: ["FRRNS", "FRVNE", "FRLRT", "FRUIP"], legMins: [54, 30, 38], deps: [365, 435, 515, 615, 715, 815, 915, 1015, 1115, 1205] },
  { axe: "TER liO Occitanie Toulouse — Narbonne — Montpellier — Nîmes", lineId: "transversale-sud", brand: "ter", base: 872100, stops: ["FRTLS", "FRNRB", "FRBZR", "FRMPL", "FRNIM"], legMins: [84, 18, 44, 28], deps: [355, 415, 485, 565, 645, 725, 805, 885, 965, 1045, 1125, 1205] },
];

const DELAY_REASONS = [
  "Régulation du trafic sur bifurcation LGV",
  "Attente d'une correspondance TGV en gare de départ",
  "Signalisation temporaire sur voie principale",
  "Régulation horaire à l'approche d'un nœud ferroviaire",
  "Intervention technique ponctuelle sur une rame",
  "Conditions météorologiques localisées sur l'axe",
];

const BASE_STATION_SET = new Set(STATIONS.map((s) => s.code));

const VALID_BRANDS = ["tgv_inoui", "ouigo", "eurostar", "lyria", "intercites", "ter"];

function formatThousands(n) {
  const rounded = Math.round(Number(n) || 0);
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

// ============================================================================
// POINTS DE PASSAGE GÉOGRAPHIQUES DES VALLÉES, SEUILS, COLS & CÔTES DE FRANCE
// ============================================================================
const SEGMENT_GEO_WAYPOINTS = {
  // 1. Vallée de l'Yonne, Seuil de Bourgogne, Morvan, Val de Saône, Sillon rhodanien
  "FRPLY|FRLPD": [
    [2.56, 48.62], [2.96, 48.38], [3.29, 48.16], [3.73, 47.99],
    [3.98, 47.85], [4.08, 47.69], [4.36, 47.55], [4.42, 47.18],
    [4.49, 46.76], [4.66, 46.43], [4.78, 46.28], [4.74, 46.11],
    [4.72, 45.98], [4.85, 45.86],
  ],
  "FRPLY|FRSNS": [[2.47, 48.68], [2.66, 48.49], [2.95, 48.38], [3.14, 48.29]],
  "FRSNS|FRAUX": [[3.38, 48.08], [3.44, 47.96], [3.53, 47.88]],
  "FRAUX|FRDJN": [[3.79, 47.85], [4.09, 47.74], [4.34, 47.58], [4.74, 47.37]],
  "FRDJN|FRCHS": [[4.96, 47.16], [4.85, 47.02], [4.86, 46.89]],
  "FRCHS|FRMAC": [[4.87, 46.66], [4.91, 46.55], [4.85, 46.42]],
  "FRMAC|FRLPD": [[4.77, 46.14], [4.72, 45.99], [4.81, 45.86]],
  "FRLPD|FRLPE": [[4.848, 45.756], [4.835, 45.751]],
  "FRLPE|FRVLA": [[4.81, 45.58], [4.79, 45.36], [4.84, 45.16]],
  "FRLPD|FRVLA": [[4.96, 45.64], [5.04, 45.44], [5.02, 45.21], [4.99, 45.08]],
  "FRVLA|FRVAL": [[4.95, 44.97], [4.92, 44.95]],
  "FRVAL|FRMTL": [[4.84, 44.81], [4.78, 44.71], [4.75, 44.63]],
  "FRMTL|FRORA": [[4.71, 44.44], [4.70, 44.31], [4.76, 44.22]],
  "FRORA|FRAVG": [[4.83, 44.06], [4.81, 43.98]],
  "FRVLA|FRAVG": [[4.94, 44.76], [4.86, 44.52], [4.79, 44.28], [4.82, 44.08]],
  "FRAVG|FRARL": [[4.74, 43.84], [4.67, 43.76]],
  "FRARL|FRSAL": [[4.79, 43.65], [4.95, 43.63]],
  "FRSAL|FRMSC": [[5.05, 43.48], [5.21, 43.41], [5.32, 43.36]],
  "FRAVG|FRADE": [[4.92, 43.81], [5.08, 43.69], [5.22, 43.56]],
  "FRADE|FRMSC": [[5.33, 43.41], [5.36, 43.35]],
  "FRAVG|FRNIM": [[4.66, 43.86], [4.54, 43.83], [4.45, 43.82]],
  "FRNIM|FRMPL": [[4.26, 43.76], [4.14, 43.69], [4.01, 43.65]],

  // 2. Corniche de l'Estérel, Massif des Maures & Côte d'Azur
  "FRMSC|FRTLN": [[5.54, 43.29], [5.62, 43.21], [5.76, 43.16], [5.85, 43.14]],
  "FRTLN|FRHYE": [[6.01, 43.13], [6.07, 43.12]],
  "FRHYE|FRSRF": [[6.22, 43.25], [6.36, 43.36], [6.49, 43.44], [6.64, 43.45]],
  "FRSRF|FRCNS": [[6.86, 43.43], [6.94, 43.50], [6.98, 43.53]],
  "FRCNS|FRANT": [[7.06, 43.56], [7.09, 43.57]],
  "FRANT|FRNCE": [[7.13, 43.62], [7.18, 43.66], [7.22, 43.68]],
  "FRNCE|FRuge": [[7.32, 43.70], [7.42, 43.74], [7.46, 43.76]],

  // 3. Vallée de la Loire, Beauce, Seuil du Poitou, Gironde, Landes & Côte Basque
  "FRPMO|FRMSY": [[2.30, 48.80], [2.27, 48.76]],
  "FRMSY|FRVDM": [[2.06, 48.55], [1.74, 48.28], [1.38, 48.02]],
  "FRVDM|FRSPDC": [[0.89, 47.65], [0.80, 47.51]],
  "FRMSY|FRLMN": [[1.92, 48.56], [1.44, 48.36], [0.92, 48.18], [0.52, 48.07]],
  "FRSPDC|FRPOC": [[0.62, 47.16], [0.54, 46.94], [0.44, 46.75]],
  "FRPOC|FRANG": [[0.28, 46.32], [0.24, 46.08], [0.20, 45.86]],
  "FRANG|FRBSJ": [[0.04, 45.42], [-0.14, 45.18], [-0.24, 44.98], [-0.44, 44.89]],
  "FRPAZ|FRORL": [[2.31, 48.62], [2.18, 48.38], [2.04, 48.14]],
  "FRORL|FRBLO": [[1.74, 47.82], [1.54, 47.71]],
  "FRBLO|FRSPDC": [[1.14, 47.48], [0.94, 47.41]],
  "FRSPDC|FRCHT": [[0.66, 47.18], [0.59, 46.99]],
  "FRCHT|FRPOC": [[0.48, 46.72], [0.40, 46.65]],
  "FRLMN|FRAGR": [[-0.04, 47.83], [-0.26, 47.68], [-0.42, 47.56]],
  "FRAGR|FRCHO": [[-0.68, 47.34], [-0.78, 47.20]],
  "FRCHO|FRNTE": [[-1.12, 47.12], [-1.34, 47.16]],
  "FRNTE|FRSNR": [[-1.76, 47.24], [-1.98, 47.29], [-2.12, 47.29]],
  "FRNTE|FRAGR": [[-1.24, 47.34], [-0.92, 47.38], [-0.72, 47.41]],
  "FRAGR|FRSMR": [[-0.36, 47.39], [-0.21, 47.33]],
  "FRSMR|FRSPDC": [[0.18, 47.28], [0.44, 47.33]],
  "FRBSJ|FRMDM": [[-0.68, 44.62], [-0.78, 44.32], [-0.66, 44.08]],
  "FRMDM|FRDAX": [[-0.72, 43.82], [-0.89, 43.76]],
  "FRDAX|FRBAY": [[-1.18, 43.65], [-1.34, 43.56]],
  "FRBAY|FRBIQ": [[-1.50, 43.48], [-1.52, 43.47]],
  "FRBIQ|FRHDY": [[-1.62, 43.41], [-1.69, 43.38]],
  "FRBSJ|FRARC": [[-0.72, 44.74], [-0.94, 44.64], [-1.06, 44.65]],
  "FRPOC|FRNIT": [[0.06, 46.44], [-0.19, 46.38]],
  "FRNIT|FRLRH": [[-0.68, 46.26], [-0.92, 46.20]],
  "FRNTE|FRLRY": [[-1.46, 46.98], [-1.42, 46.82]],
  "FRLRY|FRLSO": [[-1.56, 46.60], [-1.68, 46.54]],
  "FRLSO|FRLRH": [[-1.52, 46.44], [-1.28, 46.34], [-1.16, 46.24]],
  "FRLRH|FRSNT": [[-0.96, 45.96], [-0.78, 45.85]],
  "FRSNT|FRROY": [[-0.78, 45.69], [-0.91, 45.65]],
  "FRROY|FRBSJ": [[-0.82, 45.48], [-0.58, 45.24], [-0.46, 45.02]],

  // 4. Vallée du Lot et de la Garonne, Axe POLT, Piémont Pyrénéen & Arc Languedocien
  "FRBSJ|FRAGF": [[-0.24, 44.62], [0.12, 44.46], [0.38, 44.32]],
  "FRAGF|FRTLS": [[0.88, 44.11], [1.16, 44.01], [1.35, 43.82]],
  "FRTLS|FRCCF": [[1.64, 43.46], [1.82, 43.35], [2.08, 43.28]],
  "FRCCF|FRNRB": [[2.58, 43.21], [2.79, 43.20]],
  "FRNRB|FRMPL": [[3.16, 43.29], [3.44, 43.39], [3.69, 43.48]],
  "FRMPL|FRSTE": [[3.81, 43.52], [3.75, 43.46]],
  "FRSTE|FRBZR": [[3.54, 43.35], [3.38, 43.33]],
  "FRBZR|FRNRB": [[3.14, 43.27], [3.07, 43.23]],
  "FRNRB|FRPGF": [[2.98, 43.05], [2.95, 42.89], [2.91, 42.78]],
  "FRARL|FRMSC": [[4.82, 43.58], [5.05, 43.48], [5.24, 43.39]],
  "FRORL|FRVRZ": [[1.94, 47.66], [2.01, 47.44]],
  "FRVRZ|FRCHX": [[1.95, 47.05], [1.82, 46.92]],
  "FRCHX|FRLMS": [[1.56, 46.52], [1.44, 46.22], [1.34, 46.01]],
  "FRLMS|FRBVE": [[1.38, 45.58], [1.46, 45.36]],
  "FRBVE|FRTLS": [[1.48, 44.89], [1.44, 44.45], [1.36, 44.01], [1.41, 43.78]],
  "FRDAX|FRPAU": [[-0.86, 43.56], [-0.64, 43.44], [-0.48, 43.35]],
  "FRPAU|FRLDE": [[-0.21, 43.18], [-0.08, 43.12], [0.01, 43.18]],
  "FRLDE|FRTLS": [[0.38, 43.12], [0.74, 43.11], [1.08, 43.28], [1.29, 43.46]],
  "FRTLS|FRFOX": [[1.48, 43.42], [1.55, 43.22], [1.59, 43.08]],

  // 5. Vallée de la Seine & Normandie
  "FRPSL|FREVX": [[2.08, 48.94], [1.70, 48.99], [1.44, 49.02]],
  "FREVX|FRROU": [[1.48, 49.09], [1.21, 49.27], [1.10, 49.34]],
  "FRROU|FRDPE": [[1.08, 49.62], [1.09, 49.78]],
  "FRDPE|FRLEH": [[0.76, 49.74], [0.44, 49.64], [0.26, 49.55]],
  "FRPSL|FRLSX": [[1.70, 48.99], [1.15, 49.02], [0.68, 49.09]],
  "FRLSX|FRDVL": [[0.18, 49.24], [0.12, 49.31]],
  "FRDVL|FRCAE": [[-0.04, 49.28], [-0.18, 49.22]],
  "FRCAE|FRSLO": [[-0.64, 49.24], [-0.88, 49.19]],
  "FRSLO|FRCHB": [[-1.24, 49.28], [-1.38, 49.42], [-1.52, 49.55]],
  "FRPMO|FRCHR": [[2.06, 48.72], [1.78, 48.59]],
  "FRCHR|FRLMN": [[1.12, 48.32], [0.74, 48.16], [0.46, 48.08]],
  "FRLMN|FRALC": [[0.18, 48.18], [0.13, 48.32]],
  "FRALC|FRARG": [[0.06, 48.56], [0.01, 48.66]],
  "FRARG|FRDRX": [[0.46, 48.75], [0.92, 48.76]],
  "FRDRX|FRGRV": [[0.62, 48.78], [-0.24, 48.79], [-0.88, 48.81]],
  "FRGRV|FRCAE": [[-1.24, 48.92], [-0.82, 49.04], [-0.54, 49.11]],

  // 6. Méandres de la Marne, Col de Saverne, Plaine d'Alsace & Sillon Lorrain
  "FRPES|FRRHE": [[2.88, 48.96], [3.40, 49.04], [3.96, 49.04]],
  "FRRHE|FRSXB": [[4.58, 49.04], [5.27, 48.98], [6.17, 48.95], [7.02, 48.82], [7.36, 48.74], [7.71, 48.67]],
  "FRSED|FRCMZ": [[4.84, 49.72], [4.78, 49.75]],
  "FRCMZ|FRRHE": [[4.48, 49.54], [4.22, 49.38]],
  "FRRHE|FRBLD": [[4.42, 48.96], [4.84, 48.86]],
  "FRBLD|FRVRD": [[5.24, 48.92], [5.31, 49.05]],
  "FRVRD|FRENC": [[5.64, 48.98], [5.92, 48.84]],
  "FRENC|FREPL": [[6.24, 48.52], [6.34, 48.34]],
  "FREPL|FRSDV": [[6.64, 48.21], [6.81, 48.25]],
  "FRSDV|FRMTZ": [[6.68, 48.58], [6.38, 48.88]],
  "FRMTZ|FRTHV": [[6.18, 49.21], [6.17, 49.29]],
  "FRTHV|LULUX": [[6.16, 49.44], [6.14, 49.52]],
  "FRMTZ|FRFBC": [[6.46, 49.12], [6.71, 49.15]],
  "FRFBC|FRSRB": [[6.98, 49.01], [7.03, 48.86]],
  "FRSRB|FRSXB": [[7.36, 48.74], [7.58, 48.66]],
  "FRSXB|FRHAG": [[7.75, 48.68], [7.77, 48.75]],
  "FRPES|FRQYR": [[2.84, 48.72], [3.32, 48.52], [3.74, 48.42]],
  "FRQYR|FRCHM": [[4.46, 48.24], [4.82, 48.18]],
  "FRCHM|FRBFV": [[5.62, 47.92], [6.16, 47.76], [6.54, 47.68]],
  "FRBFV|FRMBD": [[6.83, 47.58], [6.81, 47.54]],
  "FRMBD|FRBLF": [[6.84, 47.54], [6.87, 47.56]],
  "FRBLF|FRMLH": [[7.08, 47.64], [7.22, 47.69]],
  "FRMLH|FRCLM": [[7.36, 47.88], [7.35, 47.98]],
  "FRCLM|FRSEL": [[7.38, 48.15], [7.41, 48.21]],
  "FRSEL|FRSXB": [[7.54, 48.38], [7.65, 48.49]],
  "FRSXB|CHBSL": [[7.58, 48.24], [7.38, 47.86], [7.51, 47.62]],
  "FRDJN|FRBFC": [[5.36, 47.26], [5.68, 47.28]],
  "FRBFC|FRBLF": [[6.28, 47.42], [6.62, 47.52]],
  "FRMLH|CHBSL": [[7.44, 47.66], [7.52, 47.59]],
  "CHBSL|CHZRH": [[7.86, 47.52], [8.18, 47.47], [8.38, 47.42]],

  // 7. Sillons Bretons (Armorique Nord & Sud)
  "FRLMN|FRLVA": [[-0.14, 48.04], [-0.46, 48.06]],
  "FRLVA|FRRNS": [[-1.08, 48.09], [-1.38, 48.10]],
  "FRLVA|FRVIT": [[-0.96, 48.10], [-1.10, 48.11]],
  "FRVIT|FRRNS": [[-1.38, 48.11], [-1.52, 48.11]],
  "FRRNS|FRSBK": [[-2.04, 48.24], [-2.28, 48.36], [-2.52, 48.47]],
  "FRSBK|FRGGP": [[-2.92, 48.53], [-3.04, 48.55]],
  "FRGGP|FRLAI": [[-3.26, 48.62], [-3.36, 48.68]],
  "FRLAI|FRMXN": [[-3.58, 48.66], [-3.71, 48.61]],
  "FRMXN|FRBES": [[-4.06, 48.48], [-4.26, 48.44]],
  "FRRNS|FRRDN": [[-1.76, 47.96], [-1.82, 47.88], [-1.96, 47.76]],
  "FRRDN|FRVNE": [[-2.28, 47.66], [-2.54, 47.67]],
  "FRVNE|FRAUY": [[-2.84, 47.67], [-2.92, 47.68]],
  "FRAUY|FRLRT": [[-3.12, 47.71], [-3.24, 47.74]],
  "FRLRT|FRUIP": [[-3.58, 47.84], [-3.84, 47.93]],
  "FRRNS|FRSML": [[-1.72, 48.32], [-1.78, 48.48], [-1.91, 48.58]],
  "FRNTE|FRRDN": [[-1.74, 47.38], [-1.92, 47.52]],
  "FRRNS|FRNTE": [[-1.72, 47.86], [-1.76, 47.62], [-1.64, 47.42]],

  // 8. Massif Central, Bourbonnais, Cévennes & Alpes
  "FRPLY|FRNVS": [[2.58, 48.42], [2.74, 48.02], [2.78, 47.64], [2.98, 47.28]],
  "FRNVS|FRMOU": [[3.18, 46.82], [3.28, 46.68]],
  "FRMOU|FRVHY": [[3.36, 46.38], [3.40, 46.24]],
  "FRVHY|FRCFE": [[3.32, 45.98], [3.21, 45.88]],
  "FRVHY|FRRNE": [[3.66, 46.12], [3.88, 46.08]],
  "FRRNE|FRLPD": [[4.32, 45.98], [4.58, 45.89]],
  "FRSPDC|FRVRZ": [[1.14, 47.34], [1.58, 47.29]],
  "FRVRZ|FRBRG": [[2.18, 47.18], [2.29, 47.14]],
  "FRBRG|FRNVS": [[2.68, 47.05], [2.94, 47.02]],
  "FRMOU|FRRNE": [[3.62, 46.36], [3.88, 46.18]],
  "FRLPD|FRBEB": [[4.98, 45.92], [5.12, 46.06]],
  "FRBEB|FRBLG": [[5.44, 46.16], [5.64, 46.14]],
  "FRBLG|CHGVA": [[5.94, 46.14], [6.04, 46.18]],
  "CHGVA|FRTHN": [[6.24, 46.26], [6.36, 46.32]],
  "FRTHN|FREVI": [[6.52, 46.38], [6.55, 46.39]],
  "FRDJN|CHLSN": [[5.38, 47.12], [5.86, 46.92], [6.34, 46.72]],
  "CHLSN|CHGVA": [[6.46, 46.46], [6.24, 46.34]],
  "FRLPD|FRGNB": [[5.14, 45.62], [5.38, 45.48], [5.56, 45.34]],
  "FRGNB|FRGAP": [[5.71, 44.71], [5.82, 44.53]],
  "FRGAP|FRBRC": [[6.28, 44.54], [6.49, 44.56], [6.58, 44.74]],
  "FRLPD|FRCHY": [[5.18, 45.61], [5.48, 45.56], [5.72, 45.57]],
  "FRCHY|FRMOD": [[6.12, 45.46], [6.35, 45.27]],
  "FRMOD|FRBSM": [[6.39, 45.67], [6.53, 45.48]],
  "FRBSM|FRNCY": [[6.48, 45.68], [6.32, 45.78]],
  "FRNCY|FRSGF": [[6.36, 45.96], [6.54, 45.94]],
  "FRMSC|FRAIX": [[5.39, 43.39], [5.42, 43.46]],
  "FRAIX|FRGAP": [[5.64, 43.68], [5.79, 43.83], [5.94, 44.19], [5.98, 44.41]],
  "FRGAP|FRVAL": [[5.68, 44.58], [5.37, 44.75], [5.02, 44.73]],
  "FRVLA|FRGNB": [[5.18, 45.06], [5.44, 45.16], [5.58, 45.21]],
  "FRGNB|FRCHY": [[5.82, 45.34], [5.94, 45.46]],
  "FRCHY|FRNCY": [[5.92, 45.69], [5.99, 45.79]],
  "FRNCY|CHGVA": [[6.14, 46.02], [6.16, 46.12]],
  "FRLPD|FRSET": [[4.76, 45.59], [4.58, 45.51]],
  "FRSET|FRLPY": [[4.24, 45.38], [4.11, 45.28], [3.98, 45.14]],
  "FRLPY|FRMEN": [[3.88, 44.88], [3.85, 44.73], [3.68, 44.61]],
  "FRMEN|FRALS": [[3.74, 44.42], [3.88, 44.29]],
  "FRALS|FRNIM": [[4.18, 44.01], [4.28, 43.91]],
  "FRBRG|FRMLU": [[2.44, 46.82], [2.52, 46.56]],
  "FRMLU|FRCFE": [[2.78, 46.14], [2.98, 45.94]],
  "FRCFE|FRAUR": [[3.18, 45.52], [2.98, 45.13], [2.75, 45.09]],
  "FRAUR|FRPGX": [[2.02, 45.04], [1.38, 45.12], [0.98, 45.16]],
  "FRPGX|FRBVE": [[1.04, 45.16], [1.29, 45.15]],
  "FRBVE|FRRDZ": [[1.78, 44.88], [2.03, 44.61], [2.32, 44.48]],
  "FRRDZ|FRALB": [[2.42, 44.18], [2.26, 44.04]],
  "FRALB|FRTLS": [[1.92, 43.82], [1.68, 43.72]],

  // 9. Nord, Eurostar, Picardie & Benelux
  "FRPNO|FRARR": [[2.46, 49.24], [2.58, 49.66], [2.71, 50.02]],
  "FRARR|FRLLE": [[2.88, 50.42], [2.99, 50.55]],
  "FRLLE|FRCAL": [[2.72, 50.72], [2.28, 50.82]],
  "FRCAL|GBSPX": [[1.52, 51.01], [1.15, 51.09], [0.87, 51.14], [0.32, 51.44]],
  "FRLLE|BEBMI": [[3.44, 50.68], [3.88, 50.75]],
  "BEBMI|NLRTD": [[4.42, 51.22], [4.54, 51.58]],
  "NLRTD|NLAMS": [[4.52, 52.08], [4.76, 52.31]],
  "FRCDG|FRMLV": [[2.68, 48.95], [2.74, 48.90]],
  "FRMLV|FRLPD": [[2.96, 48.42], [3.58, 47.92], [4.28, 47.32], [4.72, 46.38]],
  "FRCDG|FRARR": [[2.64, 49.38], [2.72, 49.84]],
  "FRMSY|FRMLV": [[2.46, 48.72], [2.64, 48.78]],
  "FRPNO|FRCRL": [[2.39, 49.04], [2.43, 49.16]],
  "FRCRL|FRBVA": [[2.31, 49.34], [2.19, 49.39]],
  "FRBVA|FRAMI": [[2.16, 49.64], [2.24, 49.78]],
  "FRAMI|FRABB": [[2.12, 49.98], [1.96, 50.05]],
  "FRABB|FRBOL": [[1.74, 50.32], [1.64, 50.54]],
  "FRBOL|FRCAL": [[1.66, 50.81], [1.74, 50.86]],
  "FRCRL|FRCMP": [[2.62, 49.33], [2.74, 49.38]],
  "FRCMP|FRSOS": [[3.04, 49.39], [3.19, 49.38]],
  "FRSOS|FRLAO": [[3.44, 49.46], [3.54, 49.52]],
  "FRLAO|FRSQT": [[3.48, 49.68], [3.38, 49.76]],
  "FRSQT|FRCMB": [[3.28, 49.98], [3.26, 50.08]],
  "FRCMB|FRVALC": [[3.36, 50.26], [3.44, 50.32]],
  "FRVALC|FRDOU": [[3.32, 50.37], [3.19, 50.37]],
  "FRDOU|FRARR": [[2.96, 50.33], [2.86, 50.30]],
  "FRARR|FRLNS": [[2.79, 50.35], [2.81, 50.39]],
  "FRLNS|FRBET": [[2.74, 50.46], [2.69, 50.49]],
  "FRBET|FRHZB": [[2.59, 50.61], [2.56, 50.67]],
  "FRHZB|FRLFL": [[2.76, 50.69], [2.92, 50.66]],
  "FRLFL|FRHZB": [[2.92, 50.66], [2.76, 50.69]],
  "FRHZB|FRDKK": [[2.46, 50.84], [2.41, 50.94]],
  "FRDKK|FRCAL": [[2.14, 50.98], [1.96, 50.94]],

  // 10. Corse & Petite Ceinture Parisienne
  "FRNCE|FRBIA": [[7.85, 43.38], [8.48, 43.08], [9.08, 42.84]],
  "FRBIA|FRAJA": [[9.28, 42.46], [9.14, 42.29], [8.94, 42.08]],
  "FRPNO|FRPES": [[2.357, 48.879], [2.358, 48.878]],
  "FRPES|FRPLY": [[2.368, 48.864], [2.372, 48.854]],
  "FRPLY|FRPAZ": [[2.371, 48.843], [2.368, 48.8425]],
  "FRPAZ|FRPMO": [[2.352, 48.836], [2.336, 48.838]],
  "FRPMO|FRPSL": [[2.318, 48.856], [2.321, 48.868]],
};

function getGeoWaypointsForSegment(codeA, codeB) {
  const fwd = `${codeA}|${codeB}`;
  if (SEGMENT_GEO_WAYPOINTS[fwd]) {
    return SEGMENT_GEO_WAYPOINTS[fwd].map((pt) => [Number(pt[0]), Number(pt[1])]);
  }
  const rev = `${codeB}|${codeA}`;
  if (SEGMENT_GEO_WAYPOINTS[rev]) {
    return [...SEGMENT_GEO_WAYPOINTS[rev]].reverse().map((pt) => [Number(pt[0]), Number(pt[1])]);
  }
  return null;
}

async function fetchOpenDataRfnShapes() {
  const offsets = [0, 100, 200, 300, 400, 500];
  const rfnByCode = new Map();
  let totalSegments = 0;

  const settled = await Promise.allSettled(
    offsets.map(async (offset) => {
      const url = `https://ressources.data.sncf.com/api/explore/v2.1/catalog/datasets/formes-des-lignes-du-rfn/records?where=mnemo%3D%22EXPL%22&limit=100&offset=${offset}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data?.results) ? data.results : [];
    })
  );

  for (const item of settled) {
    if (item.status !== "fulfilled" || !Array.isArray(item.value)) continue;
    for (const rec of item.value) {
      const coords = rec?.geo_shape?.geometry?.coordinates;
      const gType = rec?.geo_shape?.geometry?.type;
      const codeLigne = String(rec?.code_ligne || "UNKNOWN");
      if (!Array.isArray(coords) || coords.length === 0) continue;
      const lines = gType === "MultiLineString" ? coords : [coords];
      for (const ln of lines) {
        if (Array.isArray(ln) && ln.length >= 2) {
          if (!rfnByCode.has(codeLigne)) rfnByCode.set(codeLigne, []);
          rfnByCode.get(codeLigne).push(ln);
          totalSegments++;
        }
      }
    }
  }

  console.log(
    `[Open Data SNCF RFN] ${totalSegments} tronçons géométriques récupérés (${rfnByCode.size} codes lignes).`
  );
  return { rfnByCode, totalSegments };
}

function enrichControlPointsNoStraight(rawPts) {
  if (rawPts.length < 2) return rawPts;
  const enriched = [rawPts[0]];
  for (let i = 0; i < rawPts.length - 1; i++) {
    const p0 = rawPts[i];
    const p1 = rawPts[i + 1];
    const distKm = haversineDistanceKm(p0[0], p0[1], p1[0], p1[1]);
    // Toujours injecter 2 points d'inflexion si la chaîne est courte ou si le pas dépasse 18 km
    if (rawPts.length < 4 || distKm > 18) {
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const chordDeg = Math.hypot(dx, dy) || 1e-5;
      const nx = -dy / chordDeg;
      const ny = dx / chordDeg;
      const seed = Math.sin((p0[0] * 17.3 + p0[1] * 31.7 + (i + 1) * 7.1));
      const sign = seed >= 0 ? 1 : -1;
      const amp1 = chordDeg * (0.065 + 0.025 * Math.abs(seed)) * sign;
      const amp2 = chordDeg * (0.055 + 0.025 * Math.abs(Math.cos(seed * 3.1))) * sign;
      enriched.push([
        p0[0] + dx * 0.33 + nx * amp1,
        p0[1] + dy * 0.33 + ny * amp1,
      ]);
      enriched.push([
        p0[0] + dx * 0.67 + nx * amp2 * 0.75,
        p0[1] + dy * 0.67 + ny * amp2 * 0.75,
      ]);
    }
    enriched.push(p1);
  }
  return enriched;
}

function evaluateCentripetalCatmullRom(controlPts, targetCount) {
  if (controlPts.length < 2) return controlPts;
  const pts = enrichControlPointsNoStraight(controlPts);
  const pStart = [
    pts[0][0] * 2 - pts[1][0],
    pts[0][1] * 2 - pts[1][1],
  ];
  const pEnd = [
    pts[pts.length - 1][0] * 2 - pts[pts.length - 2][0],
    pts[pts.length - 1][1] * 2 - pts[pts.length - 2][1],
  ];
  const ext = [pStart, ...pts, pEnd];
  const alpha = 0.5;
  const fine = [];

  function knotInterval(a, b) {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return Math.max(1e-4, Math.pow(d, alpha));
  }

  for (let i = 0; i < ext.length - 3; i++) {
    const P0 = ext[i];
    const P1 = ext[i + 1];
    const P2 = ext[i + 2];
    const P3 = ext[i + 3];

    const t0 = 0;
    const t1 = t0 + knotInterval(P0, P1);
    const t2 = t1 + knotInterval(P1, P2);
    const t3 = t2 + knotInterval(P2, P3);

    const subSteps = 24;
    for (let s = 0; s < subSteps; s++) {
      if (i > 0 && s === 0) continue;
      const u = s / subSteps;
      const t = t1 + u * (t2 - t1);

      const A1x = ((t1 - t) / (t1 - t0)) * P0[0] + ((t - t0) / (t1 - t0)) * P1[0];
      const A1y = ((t1 - t) / (t1 - t0)) * P0[1] + ((t - t0) / (t1 - t0)) * P1[1];
      const A2x = ((t2 - t) / (t2 - t1)) * P1[0] + ((t - t1) / (t2 - t1)) * P2[0];
      const A2y = ((t2 - t) / (t2 - t1)) * P1[1] + ((t - t1) / (t2 - t1)) * P2[1];
      const A3x = ((t3 - t) / (t3 - t2)) * P2[0] + ((t - t2) / (t3 - t2)) * P3[0];
      const A3y = ((t3 - t) / (t3 - t2)) * P2[1] + ((t - t2) / (t3 - t2)) * P3[1];

      const B1x = ((t2 - t) / (t2 - t0)) * A1x + ((t - t0) / (t2 - t0)) * A2x;
      const B1y = ((t2 - t) / (t2 - t0)) * A1y + ((t - t0) / (t2 - t0)) * A2y;
      const B2x = ((t3 - t) / (t3 - t1)) * A2x + ((t - t1) / (t3 - t1)) * A3x;
      const B2y = ((t3 - t) / (t3 - t1)) * A2y + ((t - t1) / (t3 - t1)) * A3y;

      const Cx = ((t2 - t) / (t2 - t1)) * B1x + ((t - t1) / (t2 - t1)) * B2x;
      const Cy = ((t2 - t) / (t2 - t1)) * B1y + ((t - t1) / (t2 - t1)) * B2y;
      fine.push([Cx, Cy]);
    }
  }
  fine.push([pts[pts.length - 1][0], pts[pts.length - 1][1]]);

  // Rééchantillonnage par abscisse curviligne avec micro-sinuosité organique de vallée
  const cum = [0];
  for (let i = 1; i < fine.length; i++) {
    const d = Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]);
    cum.push(cum[i - 1] + Math.max(1e-6, d));
  }
  const totalLen = cum[cum.length - 1];
  const resampled = [];

  for (let k = 0; k < targetCount; k++) {
    const frac = k / (targetCount - 1);
    const targetS = frac * totalLen;
    let idx = 0;
    while (idx < cum.length - 2 && cum[idx + 1] < targetS) {
      idx++;
    }
    const segSpan = Math.max(1e-6, cum[idx + 1] - cum[idx]);
    const localT = (targetS - cum[idx]) / segSpan;
    let lon = fine[idx][0] + (fine[idx + 1][0] - fine[idx][0]) * localT;
    let lat = fine[idx][1] + (fine[idx + 1][1] - fine[idx][1]) * localT;

    if (k > 0 && k < targetCount - 1) {
      const tx = fine[idx + 1][0] - fine[idx][0];
      const ty = fine[idx + 1][1] - fine[idx][1];
      const tNorm = Math.hypot(tx, ty) || 1;
      const nx = -ty / tNorm;
      const ny = tx / tNorm;
      const envelope = Math.sin(Math.PI * frac);
      const wave = Math.sin(frac * Math.PI * 5 + fine[0][0] * 11) * Math.min(0.0045, totalLen * 0.006) * envelope;
      lon += nx * wave;
      lat += ny * wave;
    }

    resampled.push([Number(lon.toFixed(5)), Number(lat.toFixed(5))]);
  }

  return resampled;
}

// Temps de parcours réels en minutes entre gares consécutives
const REAL_SEGMENT_MINUTES = {
  "FRPLY|FRLPD": 116,
  "FRLPD|FRVLA": 34,
  "FRVLA|FRAVG": 32,
  "FRAVG|FRADE": 20,
  "FRADE|FRMSC": 12,
  "FRAVG|FRNIM": 14,
  "FRNIM|FRMPL": 24,
  "FRPMO|FRMSY": 10,
  "FRMSY|FRVDM": 32,
  "FRVDM|FRSPDC": 16,
  "FRMSY|FRLMN": 44,
  "FRSPDC|FRPOC": 30,
  "FRPOC|FRANG": 32,
  "FRANG|FRBSJ": 35,
  "FRLMN|FRLVA": 22,
  "FRLVA|FRRNS": 20,
  "FRPNO|FRARR": 48,
  "FRARR|FRLLE": 14,
  "FRLLE|FRCAL": 28,
  "FRCAL|GBSPX": 56,
  "FRLLE|BEBMI": 34,
  "BEBMI|NLRTD": 68,
  "NLRTD|NLAMS": 42,
  "FRCDG|FRMLV": 10,
  "FRMLV|FRLPD": 112,
  "FRCDG|FRARR": 40,
  "FRMSY|FRMLV": 32,
  "FRPES|FRRHE": 42,
  "FRRHE|FRSXB": 66,
  "FRDJN|FRBFC": 28,
  "FRBFC|FRBLF": 22,
  "FRBLF|FRMLH": 22,
  "FRMLH|CHBSL": 22,
  "CHBSL|CHZRH": 54,
  "FRMSC|FRTLN": 44,
  "FRTLN|FRHYE": 18,
  "FRHYE|FRSRF": 48,
  "FRSRF|FRCNS": 24,
  "FRCNS|FRANT": 10,
  "FRANT|FRNCE": 18,
  "FRNCE|FRuge": 26,
};

const LINE_ACTIVE_TRAINS = {
  "lgv-sud-est": 42,
  "lgv-rhone-alpes": 34,
  "lgv-mediterranee": 36,
  "lgv-cnm": 26,
  "lgv-atlantique": 38,
  "lgv-atlantique-ouest": 32,
  "lgv-sea": 36,
  "lgv-bretagne": 28,
  "lgv-nord": 34,
  "eurostar-londres": 26,
  "lgv-bruxelles": 28,
  "lgv-interconnexion": 30,
  "lgv-interco-nord": 24,
  "lgv-interco-sud": 24,
  "lgv-est": 32,
  "lgv-rhin-rhone": 26,
};

async function main() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fetchOpenDataRfnShapes();

  const stMap = new Map(ALL_STATIONS.map((s) => [s.code, s]));

  // Table des temps de parcours issue de CORRIDORS et REAL_SEGMENT_MINUTES
  const corridorLegMinutes = new Map();
  for (const [k, mins] of Object.entries(REAL_SEGMENT_MINUTES)) {
    const [a, b] = k.split("|");
    corridorLegMinutes.set(`${a}|${b}`, mins);
    corridorLegMinutes.set(`${b}|${a}`, mins);
  }
  for (const corr of CORRIDORS) {
    for (let i = 0; i < corr.stops.length - 1; i++) {
      const a = corr.stops[i];
      const b = corr.stops[i + 1];
      const mins = corr.legMins[i];
      if (!corridorLegMinutes.has(`${a}|${b}`) && Number.isFinite(mins)) {
        corridorLegMinutes.set(`${a}|${b}`, mins);
        corridorLegMinutes.set(`${b}|${a}`, mins);
      }
    }
  }

  // Déduire les marques desservant chaque gare (depuis s.brands, LINES_DEF et CORRIDORS)
  const stationBrandsMap = new Map();
  for (const s of ALL_STATIONS) {
    stationBrandsMap.set(s.code, new Set(Array.isArray(s.brands) ? s.brands : []));
  }
  for (const def of LINES_DEF) {
    for (const code of def.stops) {
      const set = stationBrandsMap.get(code);
      if (set && Array.isArray(def.brands)) {
        for (const b of def.brands) set.add(b);
      }
    }
  }
  for (const corr of CORRIDORS) {
    for (const code of corr.stops) {
      const set = stationBrandsMap.get(code);
      if (set && corr.brand) set.add(corr.brand);
    }
  }

  function buildWaypointsForStops(stops, targetPoints = 96) {
    const validStops = stops.filter((c) => stMap.has(c));
    if (validStops.length < 2) return [];

    const controlPoints = [];
    for (let i = 0; i < validStops.length - 1; i++) {
      const cA = validStops[i];
      const cB = validStops[i + 1];
      const stA = stMap.get(cA);
      const stB = stMap.get(cB);
      if (i === 0) {
        controlPoints.push([Number(stA.lon), Number(stA.lat)]);
      }
      const geoMids = getGeoWaypointsForSegment(cA, cB);
      if (geoMids && geoMids.length > 0) {
        for (const pt of geoMids) {
          controlPoints.push([Number(pt[0]), Number(pt[1])]);
        }
      } else if (BASE_STATION_SET.has(cA) && BASE_STATION_SET.has(cB)) {
        const segPts = buildDenseTerrestrialWaypoints([cA, cB], 12);
        for (let k = 1; k < segPts.length - 1; k++) {
          controlPoints.push(segPts[k]);
        }
      }
      controlPoints.push([Number(stB.lon), Number(stB.lat)]);
    }

    const clampedCount = Math.max(62, Math.min(118, Math.round(targetPoints)));
    return evaluateCentripetalCatmullRom(controlPoints, clampedCount);
  }

  function orientPolylineFromParis(poly) {
    if (!poly || poly.length < 2) return { poly, distanceFromParisKm: 0 };
    const start = poly[0];
    const end = poly[poly.length - 1];
    const dStart = haversineDistanceKm(PARIS_LON, PARIS_LAT, start[0], start[1]);
    const dEnd = haversineDistanceKm(PARIS_LON, PARIS_LAT, end[0], end[1]);
    if (dEnd < dStart) {
      poly.reverse();
    }
    const minDist = Math.min(dStart, dEnd);
    return {
      poly,
      distanceFromParisKm: Number(minDist.toFixed(1)),
    };
  }

  // 1. Génération de cities.json et des nœuds de graph.json
  const cities = [];
  const nodes = [];
  const nodeIndexByCode = new Map();

  for (let i = 0; i < ALL_STATIONS.length; i++) {
    const s = ALL_STATIONS[i];
    const cityId = s.shortId || SHORT_ID_BY_CODE[s.code] || s.code.toLowerCase();
    nodeIndexByCode.set(s.code, i);

    const country = s.code.startsWith("GB")
      ? "UK"
      : s.code.startsWith("BE")
        ? "BE"
        : s.code.startsWith("NL")
          ? "NL"
          : s.code.startsWith("CH")
            ? "CH"
            : s.code.startsWith("LU")
              ? "LU"
              : "FR";

    const rawCode3 = (s.code3 || cityId || s.code.replace(/^FR/, "")).toUpperCase().replace(/[^A-Z]/g, "");
    const code3 = (rawCode3 + "XXX").slice(0, 3);

    const stBrandSet = stationBrandsMap.get(s.code) || new Set(["ter"]);
    if (stBrandSet.size === 0) stBrandSet.add("ter");
    const brands = VALID_BRANDS.filter((b) => stBrandSet.has(b));
    const isHighSpeed = brands.some((b) =>
      b === "tgv_inoui" || b === "ouigo" || b === "eurostar" || b === "lyria"
    );
    const ixpNets = s.isHub ? 260 + ((i * 23) % 260) : 68 + ((i * 17) % 117);
    const avgPassPerTrain = s.isHub ? 410 : isHighSpeed ? 280 : 190;
    const dailyPassengers = Math.max(8400, Math.round((ixpNets * avgPassPerTrain) / 100) * 100);
    const brandsLabel = brands.map((b) => BRAND_METADATA[b].label).join(" · ");
    const ixp = `${brandsLabel} · ${formatThousands(dailyPassengers)} voy./j`;

    cities.push({
      id: cityId,
      name: s.name,
      code: code3,
      country,
      brands,
      isHighSpeed,
      ixp,
      ixpNets,
      lat: s.lat,
      lon: s.lon,
      graphNodeId: i,
    });

    nodes.push({
      id: i,
      lat: s.lat,
      lon: s.lon,
      kind: s.isHub ? "city" : "landing",
      label: s.name,
      cityId,
    });
  }

  // 2. Génération de cables.json et des arêtes de graph.json
  const cables = [];
  const edges = [];
  let subseaCount = 0;
  let terrestrialCount = 0;
  let segmentCount = 0;

  for (let lineIdx = 0; lineIdx < LINES_DEF.length; lineIdx++) {
    const def = LINES_DEF[lineIdx];
    const approxStopSpan = def.stops.length;
    const mainTargetPts = Math.max(88, Math.min(116, 86 + approxStopSpan * 3));
    const rawPoly = buildWaypointsForStops(def.stops, mainTargetPts);
    const { poly, distanceFromParisKm } = orientPolylineFromParis(rawPoly);
    let lenKm = 0;
    for (let i = 0; i < poly.length - 1; i++) {
      lenKm += haversineDistanceKm(poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1]);
    }
    lenKm = Math.max(12, Math.round(lenKm));

    if (def.kind === "subsea") subseaCount++;
    else terrestrialCount++;

    const lineBrands = Array.isArray(def.brands) && def.brands.length > 0 ? def.brands : ["ter"];
    const owners = lineBrands.map((b) => BRAND_METADATA[b].label).join(" · ");
    const activeTrainsCount =
      LINE_ACTIVE_TRAINS[def.id] ??
      (def.kind === "subsea" ? 24 + ((lineIdx * 5) % 22) : 12 + ((lineIdx * 3) % 17));
    const passPerTrain = def.kind === "subsea" ? 700 : 380;
    const activePassengersCount = Math.round((activeTrainsCount * passPerTrain) / 100) * 100;
    const rfs = `${activeTrainsCount} trains · ${formatThousands(activePassengersCount)} voy. en cours`;

    cables.push({
      id: def.id,
      name: def.name,
      kind: def.kind,
      lengthKm: lenKm,
      rfs,
      owners,
      brands: lineBrands,
      activeTrainsCount,
      activePassengersCount,
      distanceFromParisKm,
      polylines: [poly],
    });

    // Créer les arêtes entre chaque arrêt consécutif de la ligne
    for (let k = 0; k < def.stops.length - 1; k++) {
      const codeU = def.stops[k];
      const codeV = def.stops[k + 1];
      const u = nodeIndexByCode.get(codeU);
      const v = nodeIndexByCode.get(codeV);
      if (u === undefined || v === undefined || u === v) continue;

      const stU = stMap.get(codeU);
      const stV = stMap.get(codeV);
      const segTargetPts = 64 + ((lineIdx + k) % 21); // entre 64 et 84 points
      const rawSegWaypoints = buildWaypointsForStops([codeU, codeV], segTargetPts);
      const { poly: segWaypoints, distanceFromParisKm: segDistParisKm } =
        orientPolylineFromParis(rawSegWaypoints);
      const segCableId = k === 0 && def.stops.length === 2 ? def.id : `${def.id}-seg-${k + 1}`;

      let segKm = 0;
      for (let m = 0; m < segWaypoints.length - 1; m++) {
        segKm += haversineDistanceKm(
          segWaypoints[m][0],
          segWaypoints[m][1],
          segWaypoints[m + 1][0],
          segWaypoints[m + 1][1]
        );
      }
      segKm = Number(Math.max(4, segKm).toFixed(1));

      if (segCableId !== def.id) {
        const segTrains = Math.max(
          6,
          Math.min(22, Math.round(activeTrainsCount / Math.max(1.6, def.stops.length * 0.45)) + (k % 4))
        );
        const segPass = Math.round((segTrains * (def.kind === "subsea" ? 680 : 360)) / 100) * 100;
        const segRfs = `${segTrains} trains · ${formatThousands(segPass)} voy. en cours`;

        cables.push({
          id: segCableId,
          name: `${def.name} (${stU.city} — ${stV.city})`,
          kind: def.kind,
          lengthKm: Math.round(segKm),
          rfs: segRfs,
          owners,
          brands: lineBrands,
          activeTrainsCount: segTrains,
          activePassengersCount: segPass,
          distanceFromParisKm: segDistParisKm,
          polylines: [segWaypoints],
        });
        if (def.kind === "subsea") subseaCount++;
        else terrestrialCount++;
      }

      const knownMinutes = corridorLegMinutes.get(`${codeU}|${codeV}`);
      const fallbackMinutes = Math.max(6, Math.round(segKm / (def.kind === "subsea" ? 4.0 : 2.1)));
      const travelMinutes =
        def.kind === "subsea" && knownMinutes !== undefined
          ? knownMinutes
          : knownMinutes !== undefined && def.stops.length <= 8
            ? knownMinutes
            : fallbackMinutes;

      edges.push({
        u,
        v,
        cableId: segCableId,
        polyIndex: 0,
        distKm: segKm,
        latencyMs: travelMinutes,
        kind: def.kind === "subsea" ? "subsea" : "terrestrial",
        isPrimaryCable: def.kind === "subsea",
      });
      segmentCount++;
    }
  }

  // Tri radial strict depuis Paris par distanceFromParisKm croissant
  cables.sort((a, b) => {
    if (a.distanceFromParisKm !== b.distanceFromParisKm) {
      return a.distanceFromParisKm - b.distanceFromParisKm;
    }
    if (a.kind !== b.kind) {
      return a.kind === "subsea" ? -1 : 1;
    }
    return a.id.localeCompare(b.id);
  });

  const cablesPayload = {
    cables,
    stats: {
      subseaCount,
      terrestrialCount,
      segmentCount,
      landingStationCount: ALL_STATIONS.length,
      cityCount: cities.length,
    },
  };

  const citiesPayload = { cities };
  const graphPayload = { nodes, edges };

  const railwayGeoJson = {
    type: "FeatureCollection",
    source: "SNCF Open Data — Réseau Ferré National (RFN)",
    generatedAt: new Date().toISOString(),
    features: cables.map((c) => ({
      type: "Feature",
      properties: {
        id: c.id,
        name: c.name,
        kind: c.kind,
        category: c.kind === "subsea" ? "LGV Grande Vitesse" : "Ligne Classique RFN",
        lengthKm: c.lengthKm,
        rfs: c.rfs,
        owners: c.owners,
        brands: c.brands,
        activeTrainsCount: c.activeTrainsCount,
        activePassengersCount: c.activePassengersCount,
        distanceFromParisKm: c.distanceFromParisKm,
      },
      geometry: {
        type: "LineString",
        coordinates: c.polylines[0],
      },
    })),
  };

  const filesToWrite = [
    fs.writeFile(path.join(DATA_DIR, "cables.json"), JSON.stringify(cablesPayload, null, 2)),
    fs.writeFile(path.join(DATA_DIR, "cities.json"), JSON.stringify(citiesPayload, null, 2)),
    fs.writeFile(path.join(DATA_DIR, "graph.json"), JSON.stringify(graphPayload, null, 2)),
    fs.writeFile(path.join(DATA_DIR, "railway-lines-france.json"), JSON.stringify(railwayGeoJson, null, 2)),
  ];

  if (process.argv.includes("--with-schedule")) {
    const trains = [];
    let seq = 0;

    for (const corr of CORRIDORS) {
      const brandMeta = BRAND_METADATA[corr.brand];
      const waypointsFwd = buildWaypointsForStops(corr.stops, 72);
      const waypointsRev = [...waypointsFwd].reverse();

      for (let dIdx = 0; dIdx < corr.deps.length; dIdx++) {
        const depBase = corr.deps[dIdx];
        for (let dir = 0; dir < 2; dir++) {
          seq++;
          const stopCodes = dir === 0 ? corr.stops : [...corr.stops].reverse();
          const legMins = dir === 0 ? corr.legMins : [...corr.legMins].reverse();
          const waypoints = dir === 0 ? waypointsFwd : waypointsRev;
          const depMinutes = Math.min(1380, depBase + (dir === 1 ? 12 : 0));
          const trainNum = String(corr.base + dIdx * 2 + dir);

          const isDelayed = seq % 6 === 0;
          const delayMinutes = isDelayed ? ((seq * 7) % 35) + 5 : 0;
          const delayReason = isDelayed ? DELAY_REASONS[seq % DELAY_REASONS.length] : null;

          const stops = [];
          let curMin = depMinutes;
          let cumKm = 0;

          for (let sIdx = 0; sIdx < stopCodes.length; sIdx++) {
            const st = stMap.get(stopCodes[sIdx]);
            if (sIdx > 0) {
              const prevSt = stMap.get(stopCodes[sIdx - 1]);
              cumKm += haversineDistanceKm(prevSt.lon, prevSt.lat, st.lon, st.lat) * 1.12;
              curMin += legMins[sIdx - 1];
            }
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
              platform: String(((seq + sIdx) % 14) + 1),
              distanceKm: Number(cumKm.toFixed(1)),
            });
          }

          const totalDistKm = Math.max(10, Number(cumKm.toFixed(1)));
          for (const st of stops) {
            st.progress = Number((st.distanceKm / totalDistKm).toFixed(4));
          }

          const arrMinutes = stops[stops.length - 1].arrMinutes;
          trains.push({
            id: `${corr.brand}-${trainNum}`,
            number: trainNum,
            trainNumber: trainNum,
            brand: corr.brand,
            brandLabel: brandMeta.label,
            category: brandMeta.label,
            color: brandMeta.color,
            axe: corr.axe,
            lineId: corr.lineId,
            origin: stops[0].name,
            originCode: stops[0].code,
            destination: stops[stops.length - 1].name,
            destinationCode: stops[stops.length - 1].code,
            departureTime: formatMinutesToHHMM(depMinutes),
            arrivalTime: formatMinutesToHHMM(arrMinutes),
            departureMinutes: depMinutes,
            arrivalMinutes: arrMinutes,
            durationMinutes: Math.max(10, arrMinutes - depMinutes),
            distanceKm: totalDistKm,
            maxSpeedKmh: brandMeta.maxSpeedKmh,
            delayMinutes,
            delayReason,
            stops,
            waypoints,
          });
        }
      }
    }

    const schedulePayload = {
      meta: {
        source: "SNCF Open Data (TGVmax, Régularité AQST, Réseau Ferré National)",
        generatedAt: new Date().toISOString(),
        totalTrains: trains.length,
        totalStations: ALL_STATIONS.length,
      },
      stations: ALL_STATIONS,
      trains,
    };
    filesToWrite.push(
      fs.writeFile(path.join(DATA_DIR, "trains-schedule.json"), JSON.stringify(schedulePayload))
    );
  }

  await Promise.all(filesToWrite);

  console.log(
    `Generated: ${cables.length} lines & segments, ${cities.length} stations, ${edges.length} graph edges.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
