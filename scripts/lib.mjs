// scripts/lib.mjs — gemeinsame Helfer für alle Scraper (fetch, Parser, zod, Snapshot-I/O).
// ESM (".mjs"), nur Node ≥ 22. Importiert kein src/ — reine Grundbausteine.
import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as cheerio from "cheerio";
import { z } from "zod";
import { Models } from "@opencode-ai/models";
import {
  providers as snapshotProviders,
  models as snapshotModels,
} from "@opencode-ai/models/snapshot";

/** Repo-Wurzel (eine Ebene über scripts/). */
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Absolute Pfadbasis: relative Pfade werden gegen repoRoot aufgelöst. */
export function absPath(p) {
  if (isAbsolute(p)) return p;
  return resolve(repoRoot, p);
}

/** `tests/fixtures/<name>` lesen (z. B. "zai/overview.md"). */
export async function readFixture(name) {
  return readFile(resolve(repoRoot, "tests", "fixtures", ...name.split("/")), "utf8");
}

/** Textdatei lesen (relativ zu repoRoot oder absolut). */
export async function readTextFile(p) {
  return readFile(absPath(p), "utf8");
}

/** JSON lesen; bei nicht vorhandener/defekter Datei → null. */
export async function readJsonSafe(p) {
  try {
    return JSON.parse(await readTextFile(p));
  } catch {
    return null;
  }
}

export async function writeJson(p, data) {
  const file = absPath(p);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2) + "\n");
}

/** HTTP-Text holen mit Timeout + minimalem Retry. */
export async function fetchText(url, { timeoutMs = 20000, retries = 2, delayMs = 800 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        redirect: "follow",
        headers: {
          "user-agent": "provider-plans-scraper/1.0 (+https://github.com/all-the-rest/provider-plans)",
          accept: "text/html,text/markdown,text/plain,application/json;q=0.9,*/*;q=0.5",
        },
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} für ${url}`);
      const text = await res.text();
      if (!text.trim()) throw new Error(`Leere Antwort für ${url}`);
      return text;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, delayMs * (attempt + 1)));
    }
  }
  throw new Error(`fetchText fehlgeschlagen für ${url}: ${lastErr?.message ?? lastErr}`);
}

/** Preise/Komma-Zahlen: "~~$0.15~~", "$1.4", "2.5 Credits" → Zahl; "Free"/"—" → null. */
export function parsePrice(raw) {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (/^(free|limited-time free|n\/?a|-|—|–)$/i.test(s)) return null;
  s = s
    .replace(/\\\$/g, "$")
    .replace(/~~[^~]*~~/g, "")
    .replace(/[¥€£]/g, "");
  const m = s.match(/\$?\s*(-?\d+(?:[.,]\d+)*)\b/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** Ganze Zahl: "10,000", "4,100,000,000 （4.1B）Credits" → Zahl; sonst null. */
export function parseIntOrNull(t) {
  if (t == null) return null;
  const m = String(t).match(/\d[\d.,]*/);
  if (!m) return null;
  const s = m[0].replace(/[.,]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Gleitkomma aus Rohstring (Kommas als Tausendertrenner entfernt). */
export function parseFloatOrNull(t) {
  if (t == null) return null;
  const n = Number(String(t).replace(/\s/g, "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** Normalisierter Modellname als Pattern-Map-Key: lowercase, nur [a-z0-9._]. */
export function normalizeName(s) {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9._]/g, "");
}

/**
 * Zeilen-/HTML-Tabellen-Rows extrahieren (robust für beide Dok-Formate):
 * - HTML-<table> (rendered Doku-Seiten)
 * - Markdown-Pipe-Tabellen (committete Fixtures)
 */
export function extractTableRows(text) {
  const rows = [];
  if (/<table[\s>]/i.test(text)) {
    const $ = cheerio.load(text);
    $("table").each((_, table) => {
      $(table)
        .find("tr")
        .each((_, tr) => {
          const cells = $(tr)
            .find("td, th")
            .map((_, c) => $(c).text().replace(/\s+/g, " ").trim())
            .get();
          if (cells.length) rows.push(cells);
        });
    });
  }
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").map((c) => c.trim());
    cells.shift();
    cells.pop();
    if (cells.length === 0) continue;
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
    rows.push(cells);
  }
  return rows;
}

/**
 * Anfragemuster-Zahlen: deutsche Tausendertrennung ("32.500" → 32500).
 */
function parsePatternNum(raw) {
  const cleaned = String(raw ?? "").replace(/[\s$]/g, "").replace(/[.,]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** Regex der OpenCode-„X Input‑, Y Cached‑, Z Output‑Tokens pro Anfrage"-Zeilen (aus ocgo-price-tracker übersetzt). */
const PATTERN_LINE_RE =
  /^(.+?)\s*[—–-]\s*([\d.,]+)\s*Input[-,]{0,2}\s*([\d.,]+)\s*Cached[-,]{0,2}\s*([\d.,]+)\s*Output[-,]{0,2}\s*Tokens?\s*pro\s*Anfrage\s*$/i;

/** Fallback-Anfragemuster aus Command-Code „A typical request: …" (kein Hardcode). */
export const FALLBACK_URL = "https://commandcode.ai/docs/resources/pricing-limits";
export const FALLBACK_FIXTURE = "tests/fixtures/commandcode/pricing-limits.html";
export const FALLBACK_JSON_PATH = "src/vendors/stats/fallback-pattern.json";

/**
 * Parst die dokumentierten Anfragemuster (Input/Cached/Output Tokens pro Anfrage)
 * aus Markdown-Zeilen oder einem HTML-Baum (li-Elemente). Kurzschreibweisen
 * ("GLM-5.3/5.2/5.1") erzeugen für jeden Teil einen Map-Eintrag.
 * @param {string|string[]} input Markdown-Text, HTML oder Liste von Zeilen/li-Texten
 * @returns {Map<string, {input:number, cached:number, output:number}>}
 */
export function parsePatternItems(input) {
  const lines = [];
  if (Array.isArray(input)) {
    lines.push(...input);
  } else if (typeof input === "string") {
    if (/<li[ >]/i.test(input)) {
      const $ = cheerio.load(input);
      $("li").each((_, el) => lines.push($(el).text().replace(/\s+/g, " ").trim()));
    } else {
      lines.push(...input.split(/\r?\n/));
    }
  }
  const patterns = new Map();
  for (const raw of lines) {
    const text = raw.trim().replace(/^\s*[-*+]\s+/, "").replace(/\s+/g, " ");
    const m = text.match(PATTERN_LINE_RE);
    if (!m) continue;
    const input = parsePatternNum(m[2]);
    const cached = parsePatternNum(m[3]);
    const output = parsePatternNum(m[4]);
    if (input === null || cached === null || output === null) continue;
    const parts = m[1]
      .split("/")
      .map((s) => s.trim().replace(/[*_`]/g, ""))
      .filter(Boolean);
    // Familienbewusste Auflösung: "GLM-5.3/5.2/5.1" → glm5.3/glm5.2/glm5.1,
    // damit künftige Schwestermodelle (glm-5.2 …) ihr Muster finden.
    const firstNorm = parts.length ? normalizeName(parts[0]) : "";
    const family = firstNorm.replace(/[0-9._]+/g, "");
    for (const part of parts) {
      let key = normalizeName(part);
      if (!/[a-z]/.test(key) && family) key = family + key;
      patterns.set(key, { input, cached, output });
    }
  }
  return patterns;
}

/**
 * Parst das Fallback-Anfragemuster aus der Command-Code-Doku
 * („A typical request: ~700–1K input tokens, ~125–200 output tokens, plus ~42K-56K cache reads").
 * Kein Hardcode — Mittelwerte der Spannen werden live berechnet.
 * @param {string} html Roh-HTML/RSC der pricing-limits Seite
 * @returns {{input:number,cached:number,output:number}|null}
 */
export function parseFallbackPattern(html) {
  let raw = String(html ?? "");
  // Falls HTML (mit Tags) → Text extrahieren, sonst direkt
  if (/<[a-z][\s\S]*>/i.test(raw)) {
    try {
      raw = cheerio.load(raw).text();
    } catch {
      // fallback: Tags grob entfernen
      raw = raw.replace(/<[^>]+>/g, " ");
    }
  }
  const text = raw.replace(/\s+/g, " ");
  // Zuerst die kanonische Prosa-Zeile
  const m = text.match(
    /A typical request:\s*~?\s*(\d+)\s*[–—-]\s*(\d+K?)\s*input tokens.*?~?\s*(\d+)\s*[–—-]\s*(\d+)\s*output tokens.*?~?\s*(\d+K?)\s*[–—-]\s*(\d+K?)\s*cache reads/i
  );
  if (m) {
    const toNum = (s) => {
      const raw = String(s).trim().toUpperCase();
      const isK = raw.endsWith("K");
      const n = parseFloat(raw.replace(/K$/, "").replace(/,/g, ""));
      if (!Number.isFinite(n)) return null;
      return isK ? Math.round(n * 1000) : Math.round(n);
    };
    const inA = toNum(m[1]);
    const inB = toNum(m[2]);
    const outA = toNum(m[3]);
    const outB = toNum(m[4]);
    const cacheA = toNum(m[5]);
    const cacheB = toNum(m[6]);
    if (inA !== null && inB !== null && outA !== null && outB !== null && cacheA !== null && cacheB !== null) {
      return {
        input: Math.round((inA + inB) / 2),
        cached: Math.round((cacheA + cacheB) / 2),
        output: Math.round((outA + outB) / 2),
      };
    }
  }
  // Sekundär: Calculator-Defaults (falls Prosa-Zeile fehlt) — suche Slider-Defaults
  // Bisher kein stabiler Selektor; bei Fehlschlag null zurück (Caller bricht).
  return null;
}

// ---- models.dev-Anreicherung (Kontextfenster + Hersteller) ------------------

const MODELS_DEV_URL = "https://models.dev/api.json";
const USER_AGENT = "provider-plans/0.1";

/** Anzeige-Labels für Provider-Slugs (angeglichen an cc-price-tracker). */
export const PROVIDER_LABELS = {
  zhipuai: "Z.ai",
  zai: "Z.ai",
  bigmodel: "Z.ai",
  glm: "Z.ai",
  xiaomi: "Xiaomi",
  opencode: "OpenCode",
  "opencode-go": "OpenCode Go",
  deepseek: "DeepSeek",
  anthropic: "Anthropic",
  openai: "OpenAI",
  xai: "xAI",
  google: "Google",
  minimax: "MiniMax",
  alibaba: "Alibaba",
  moonshotai: "Moonshot AI",
};

export function formatProvider(raw) {
  if (!raw) return null;
  const key = String(raw).toLowerCase();
  if (PROVIDER_LABELS[key]) return PROVIDER_LABELS[key];
  return key
    .split("-")
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : ""))
    .join(" ");
}

/** Kontextfenster (Tokens) aus models.dev-Metadaten (`limit.context`). */
export function toContextWindow(md) {
  return typeof md?.limit?.context === "number" ? md.limit.context : null;
}

/** Modell-ID ohne Provider-Prefix, normalisiert ("xiaomi/mimo-v2.6-pro" → "mimov2.6pro"). */
export function bareModelId(id) {
  const seg = String(id ?? "").split(/[/:]/).pop() ?? "";
  return seg.toLowerCase().replace(/[\s-_]+/g, "");
}

let cachedModelsDev = null;

/**
 * Lädt den models.dev-Katalog (Live, via Models-Client → `{providers, models}`)
 * mit Snapshot-Fallback. Gecacht pro Lauf.
 */
export async function loadModelsDev() {
  if (cachedModelsDev) return cachedModelsDev;
  try {
    const catalog = await Models.make({
      baseUrl: "https://models.dev",
      headers: { "User-Agent": USER_AGENT },
    }).catalog({ signal: AbortSignal.timeout(20_000) });
    cachedModelsDev = { providers: catalog.providers, models: catalog.models, source: "live" };
  } catch (err) {
    console.error(
      `[scrape] models.dev nicht erreichbar (${err instanceof Error ? err.message : String(err)}); nutze Snapshot.`
    );
    cachedModelsDev = { providers: snapshotProviders, models: snapshotModels, source: "snapshot" };
  }
  return cachedModelsDev;
}

/** Bevorzugte Provider-Slugs für die Zuordnung (in dieser Reihenfolge). */
const PREFERRED_PROVIDERS = ["zhipuai", "xiaomi", "zai", "opencode-go", "opencode"];

/**
 * Baut Lookup über ALLE Provider: Bare-Modell-ID → { md, slug }.
 * Provider-Prefixe (z. B. "xiaomi/mimo-v2.6-pro") werden auf die nackte ID
 * reduziert, damit unsere ("mimo-v2.6-pro") matcht.
 */
function buildModelsDevLookup(providers) {
  const byBare = new Map();
  const slugOf = new Map();
  const order = new Map();
  for (const [slug, pv] of Object.entries(providers ?? {})) {
    const ms = pv?.models ?? {};
    const list = Array.isArray(ms) ? ms : Object.values(ms);
    for (const md of list) {
      if (!md?.id) continue;
      const bare = bareModelId(md.id);
      const prio = PREFERRED_PROVIDERS.indexOf(slug);
      const cur = order.get(bare);
      if (!byBare.has(bare) || (prio !== -1 && (cur === -1 || prio < cur))) {
        byBare.set(bare, md);
        slugOf.set(bare, slug);
        order.set(bare, prio);
      }
    }
  }
  return (id) => {
    const bare = bareModelId(id);
    return { md: byBare.get(bare) ?? null, slug: slugOf.get(bare) ?? null };
  };
}

/**
 * Reichert Modell-Rows mit `provider` und `contextWindow` an. Overrides je
 * Vendor setzen den Anzeige-Hersteller (z. B. "Z.ai") und können Kontexte
 * festzwingen; sonst kommen sie aus models.dev (Provider-Slug → Label).
 */
export function enrichModelMeta(models, providers, overrides = {}) {
  const resolve = buildModelsDevLookup(providers);
  for (const m of models) {
    const { md, slug } = resolve(m.id);
    const ov = overrides?.[m.id] ?? overrides?.[m.name];
    if (ov && "provider" in ov) {
      m.provider = ov.provider;
    } else {
      m.provider = formatProvider(slug) ?? m.provider ?? null;
    }
    m.contextWindow =
      ov && "contextWindow" in ov ? ov.contextWindow : toContextWindow(md) ?? m.contextWindow ?? null;
  }
  return models;
}

const creditFieldsSchema = z.object({
  input: z.number().optional(),
  cached: z.number().optional(),
  output: z.number().optional(),
  inputMiss: z.number().optional(),
});

const requestPatternSchema = z.object({
  input: z.number(),
  cached: z.number(),
  output: z.number(),
});

const planSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["weekly", "monthly"]),
  priceMonthly: z.number(),
  priceQuarterlyMonthly: z.number().nullable(),
  priceYearlyMonthly: z.number().nullable(),
  credits5h: z.number().nullable(),
  creditsWeekly: z.number().nullable(),
  creditsMonthly: z.number().nullable(),
  notes: z.string().nullable(),
  sourceUrl: z.string(),
});

const modelSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: z.string().nullable().optional(),
  tier: z.enum(["peak", "off-peak"]).nullable(),
  contextWindow: z.number().nullable(),
  creditPerM: creditFieldsSchema.partial().optional(),
  apiPrice: creditFieldsSchema.partial().optional(),
  pattern: requestPatternSchema.nullable().optional(),
  note: z.string().nullable(),
});

// ---- Peak-Regeln (datengetrieben, eine Form für die ganze Tracker-Familie) ------
//
// `holidayCalendars` ist in diesem Repo eine Handpflege-Konfiguration
// (`src/vendors/holidays.json`) — kein Generator wie in den Scraper-Repos, wo
// `chinese-days` den Kalender erzeugt. Die `peak`-Blöcke der Vendors referenzieren
// nur den Schlüssel; die Daten liegen an einer Stelle.
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const holidayCalendarSchema = z.object({
  dates: z.array(z.string().regex(ISO_DATE_RE, "kein ISO-Datum (YYYY-MM-DD)")),
  coveredThrough: z.string().regex(ISO_DATE_RE, "kein ISO-Datum (YYYY-MM-DD)"),
});

export const holidayCalendarsSchema = z.record(z.string(), holidayCalendarSchema);

export const HOLIDAY_CALENDARS = (() => {
  try {
    return JSON.parse(readFileSync(resolve(repoRoot, "src", "vendors", "holidays.json"), "utf8"));
  } catch {
    return {};
  }
})();

const VALID_TIMEZONES = new Set(Intl.supportedValuesOf("timeZone"));

/** Gültiger IANA-Zeitzonenname (`UTC` ist nicht immer in `supportedValuesOf`). */
function isValidTimeZone(tz) {
  return tz === "UTC" || VALID_TIMEZONES.has(tz);
}

let holidayCalendarsChecked = false;

/** Kalender-Konfiguration prüfen: ISO-Daten, streng aufsteigend, ≤ coveredThrough. */
function assertHolidayCalendars() {
  if (holidayCalendarsChecked) return;
  holidayCalendarsSchema.parse(HOLIDAY_CALENDARS);
  for (const [key, cal] of Object.entries(HOLIDAY_CALENDARS)) {
    for (let i = 0; i < cal.dates.length; i++) {
      if (i > 0 && cal.dates[i] <= cal.dates[i - 1]) {
        throw new Error(`holidayCalendars[${key}].dates nicht streng aufsteigend bei ${cal.dates[i]}`);
      }
      if (cal.dates[i] > cal.coveredThrough) {
        throw new Error(`holidayCalendars[${key}].dates[${i}] ${cal.dates[i]} > coveredThrough ${cal.coveredThrough}`);
      }
    }
  }
  holidayCalendarsChecked = true;
}

/**
 * zod-Invarianten der Peak-Regel. Bewusst zusätzlich zu `peakSchema`, weil die
 * Regeln querfeldein (Tage/Fenster/Zone/Kalender) geprüft werden.
 *
 * Historische Abweichung zur damaligen Peak-Spezifikation §1.2:
 * `offPeak.days` darf leer sein, wenn MiMo täglich Peak hat und die Off-Peak-Zeit
 * allein im UTC-Fenster ausgedrückt wird. Durch die erzwungene Partition muss
 * `peak.days` dann {1..7} abdecken; `peak.days` selbst darf nie leer sein.
 */
export function assertPeakInvariants(peak, vendorId = "?") {
  const fail = (msg) => {
    throw new Error(`validateVendorData: Peak-Regel (${vendorId}): ${msg}`);
  };
  const p = peak.peak;
  const o = peak.offPeak;
  if (p.days.length === 0) fail("peak.days ist leer");
  if (new Set(p.days).size !== p.days.length) fail("peak.days enthält Duplikate");
  if (new Set(o.days).size !== o.days.length) fail("offPeak.days enthält Duplikate");
  const pSet = new Set(p.days);
  const oSet = new Set(o.days);
  for (const d of pSet) if (oSet.has(d)) fail(`peak.days ∩ offPeak.days ≠ ∅ (${d})`);
  for (const d of [...pSet, ...oSet]) {
    if (!Number.isInteger(d) || d < 1 || d > 7) fail(`Wochentag ${d} außerhalb 1..7`);
  }
  if (new Set([...pSet, ...oSet]).size !== 7) fail("peak.days ∪ offPeak.days ≠ {1..7}");

  if (p.windowsUtc.length === 0) fail("kein UTC-Fenster");
  for (const [s, e] of p.windowsUtc) {
    if (!Number.isInteger(s) || !Number.isInteger(e) || !(s >= 0 && s < e && e <= 24)) {
      fail(`Fenster [${s}, ${e}] verletzt 0 ≤ start < end ≤ 24`);
    }
  }
  const sorted = [...p.windowsUtc].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i][0] < sorted[i - 1][1]) fail(`Fenster [${sorted[i - 1]}] und [${sorted[i]}] überlappen`);
  }

  if (!isValidTimeZone(peak.timezone)) fail(`ungültige IANA-Zeitzone "${peak.timezone}"`);
  if (peak.holidays) {
    if (peak.holidays.policy !== "off-peak") fail(`unbekannte holidays.policy "${peak.holidays.policy}"`);
    if (!(peak.holidays.calendar in HOLIDAY_CALENDARS)) {
      fail(`holidays.calendar "${peak.holidays.calendar}" fehlt in holidayCalendars`);
    }
  }
}

/**
 * Peak-Block aus den Vendor-Angaben bauen — eine Form für alle Vendors
 * (`offPeak.allDay` ist immer `true`; `holidays` nur, wenn die Quelle Feiertage nennt).
 */
export function buildPeakConfig({
  timezone,
  days,
  windowsUtc,
  offPeakDays,
  offPeakFactor,
  holidays = null,
  effectiveFromMs = null,
}) {
  return {
    timezone,
    peak: { days, windowsUtc },
    offPeak: { days: offPeakDays, allDay: true },
    ...(holidays ? { holidays } : {}),
    phaseFactor: { peak: 1, "off-peak": offPeakFactor },
    phaseLabel: { peak: "Peak", "off-peak": "Off-Peak" },
    effectiveFromMs,
  };
}

const peakDayList = z.array(z.number().int().min(1).max(7));

// `.strict()`: entfernte Altfelder (`windows`, `weekendOffPeak`, `tzOffsetMin`,
// `timezoneLabel`) sollen den Lauf rot machen, statt still mitgeschleppt zu werden.
const peakSchema = z
  .object({
    timezone: z.string(),
    peak: z.object({
      days: peakDayList,
      windowsUtc: z.array(z.tuple([z.number().int().min(0).max(24), z.number().int().min(0).max(24)])),
    }),
    offPeak: z.object({ days: peakDayList, allDay: z.literal(true) }),
    holidays: z.object({ policy: z.literal("off-peak"), calendar: z.string() }).optional(),
    phaseFactor: z.object({ peak: z.number(), "off-peak": z.number() }),
    phaseLabel: z.object({ peak: z.string(), "off-peak": z.string() }),
    effectiveFromMs: z.number().nullable(),
  })
  .strict();

const vendorDataSchema = z.object({
  vendorId: z.enum(["zai", "mimo", "ollama"]),
  sourceUrls: z.array(z.string()),
  plans: z.array(planSchema),
  models: z.array(modelSchema),
  peak: peakSchema,
});

const changelogEntrySchema = z.object({
  id: z.string(),
  date: z.string(),
  changes: z.array(
    z.object({
      de: z.string(),
      en: z.string(),
      kind: z.enum(["added", "removed", "changed"]).optional(),
    })
  ),
});

export const changelogSchema = z.object({
  entries: z.array(changelogEntrySchema),
});

/** Liste von Modellen validieren (Pflichtfelder Pläne/Models/Peak). */
export function validateVendorData(obj, vendorId) {
  const data = vendorDataSchema.parse(obj);
  if (data.vendorId !== vendorId) {
    throw new Error(`validateVendorData: vendorId "${data.vendorId}" !== erwartet "${vendorId}"`);
  }
  assertHolidayCalendars();
  assertPeakInvariants(data.peak, vendorId);
  if (!Array.isArray(data.plans) || data.plans.length === 0) {
    throw new Error(`validateVendorData: keine Pläne für "${vendorId}"`);
  }
  if (!Array.isArray(data.models) || data.models.length === 0) {
    throw new Error(`validateVendorData: keine Modelle für "${vendorId}"`);
  }
  for (const p of data.plans) {
    if (p.creditsMonthly == null && p.creditsWeekly == null) {
      throw new Error(`validateVendorData: kein Credit-Pool für Plan "${p.id}" (${vendorId})`);
    }
  }
  const hasNum = (o) =>
    o != null && Object.values(o).some((v) => typeof v === "number" && Number.isFinite(v));
  for (const m of data.models) {
    if (m.pattern != null && (!hasNum(m.creditPerM) || !hasNum(m.apiPrice))) {
      throw new Error(
        `validateVendorData: Modell "${m.id}" (${m.tier ?? "?"}) ohne Credit/API-Preise (${vendorId})`
      );
    }
  }
  return { ...data, vendorId };
}

export function validateChangelog(obj) {
  return changelogSchema.parse(obj);
}

/**
 * Struktur-Check: Ein Modell mit API-Preisen, aber ohne Anfragemuster bricht
 * den Scrape ab (process.exit(1)), damit kein unvollständiger Snapshot entsteht.
 */
export function assertPatternConsistency(models) {
  const missing = models.filter((m) => {
    const hasApi =
      m.apiPrice && Object.values(m.apiPrice).some((v) => typeof v === "number" && Number.isFinite(v));
    return hasApi && !m.pattern;
  });
  if (missing.length) {
    console.error(
      `[consistency] Modell(e) mit API-Preisen aber ohne Pattern: ${missing
        .map((m) => `${m.id}${m.tier ? ` (${m.tier})` : ""}`)
        .join(", ")}`
    );
    process.exit(1);
  }
}

// ---- Snapshot / History / Changelog -------------------------------------------

export async function writeSnapshot(vendorId, data, opts = {}) {
  const latestPath =
    opts.latestPath ?? resolve(repoRoot, "src", "vendors", vendorId, "data", "latest.json");
  const prev = await readJsonSafe(latestPath);
  await mkdir(dirname(latestPath), { recursive: true });
  await writeFile(latestPath, JSON.stringify(data, null, 2) + "\n");
  await appendHistory(vendorId, data, opts);
  await mergeChangelog(vendorId, data, prev, opts);
}

/** data/history.json — Map vendorId → vergangene VendorPriceData-Snapshots. */
export async function appendHistory(vendorId, data, opts = {}) {
  const file = opts.historyPath ?? resolve(repoRoot, "data", "history.json");
  await mkdir(dirname(file), { recursive: true });
  const history = (await readJsonSafe(file)) ?? {};
  if (!Array.isArray(history[vendorId])) history[vendorId] = [];
  const snap = JSON.parse(JSON.stringify(data));
  const last = history[vendorId][history[vendorId].length - 1];
  // Kein Duplikat anhängen: ohne echte Änderung bleibt die History (und damit der CI-Diff) leer.
  if (last !== undefined && JSON.stringify(last) === JSON.stringify(snap)) {
    return false;
  }
  history[vendorId].push(snap);
  await writeFile(file, JSON.stringify(history, null, 2) + "\n");
  return true;
}

const CHANGE_LABELS = {
  priceMonthly: ["Monatspreis", "Monthly price"],
  priceQuarterlyMonthly: ["Quartalspreis (je Monat)", "Quarterly price (per month)"],
  priceYearlyMonthly: ["Jahrespreis (je Monat)", "Yearly price (per month)"],
  creditsWeekly: ["Wochen-Credits", "Weekly credits"],
  creditsMonthly: ["Monats-Credits", "Monthly credits"],
};

function fmtPrice(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "–";
  if (n >= 1) return `$${Math.round(n * 100) / 100}`;
  return `$${String(Math.round(n * 1e6) / 1e6)}`;
}

function fmtInt(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "–";
  return String(Math.round(n));
}

/** Credits/Token aus Credits/1M (z. B. 2500000 → "2.5", 300000000 → "300"). */
function fmtQuota(perM) {
  if (typeof perM !== "number" || !Number.isFinite(perM)) return "–";
  return String(Number((perM / 1e6).toPrecision(6)));
}

/**
 * Preis-Details eines Modells für Add/Remove-Einträge (ocgo-Vorbild:
 * "hinzugefügt ($0.435 / $0.87 / $0.0036 @ …)").
 * @returns {{de: string, en: string} | null} null wenn keine Preisdaten
 */
function modelPricing(m) {
  const c = m.creditPerM ?? {};
  const a = m.apiPrice ?? {};
  const hasCredit = ["input", "inputMiss", "output"].some(
    (f) => typeof c[f] === "number" && Number.isFinite(c[f])
  );
  const hasApi = ["input", "inputMiss", "output"].some(
    (f) => typeof a[f] === "number" && Number.isFinite(a[f])
  );
  if (!hasCredit && !hasApi) return null;
  const credits = `${fmtQuota(c.input)}/${fmtQuota(c.inputMiss)}/${fmtQuota(c.output)}`;
  const api = `${fmtPrice(a.input)}/${fmtPrice(a.inputMiss)}/${fmtPrice(a.output)}`;
  return {
    de: `Credits/Token ${credits}, API ${api} je 1M Token`,
    en: `credits/token ${credits}, API ${api} per 1M tokens`,
  };
}

/** Diff zwischen vorherigem und neuem Snapshot → Changelog-Einträge (de/en).
 * Erkannt werden (ocgo-`computeDiff` als Vorbild, reiner Key-Vergleich):
 * - Preis-/Pool-Änderungen bestehender Pläne (`CHANGE_LABELS`)
 * - hinzugefügte/entfernte Pläne (Key `p.id`)
 * - Credit- und API-Preis-Änderungen bestehender Modell-Rows
 * - hinzugefügte/entfernte Modelle (gruppiert je Modell-ID, damit Peak-/
 *   Off-Peak-Paare genau einen Eintrag ergeben)
 */
export function buildChangelogEntries(prev, next, vendorId) {
  if (!prev || !Array.isArray(prev.plans) || !Array.isArray(prev.models)) return [];
  const changes = [];
  const push = (de, en, kind) => changes.push({ de, en, kind });
  const prevPlans = new Map(prev.plans.map((p) => [p.id, p]));
  const nextPlans = new Map(next.plans.map((p) => [p.id, p]));
  for (const p of next.plans) {
    const o = prevPlans.get(p.id);
    if (!o) {
      push(
        `${p.name}: Plan hinzugefügt (Monatspreis ${fmtPrice(p.priceMonthly)})`,
        `${p.name}: plan added (monthly price ${fmtPrice(p.priceMonthly)})`,
        "added"
      );
      continue;
    }
    for (const [field, [labelDe, labelEn]] of Object.entries(CHANGE_LABELS)) {
      if (o[field] !== p[field]) {
        push(
          `${p.name}: ${labelDe} ${fmtPrice(o[field])} → ${fmtPrice(p[field])}`,
          `${p.name}: ${labelEn} ${fmtPrice(o[field])} → ${fmtPrice(p[field])}`,
          "changed"
        );
      }
    }
  }
  for (const o of prev.plans) {
    if (!nextPlans.has(o.id)) {
      push(`${o.name}: Plan entfernt`, `${o.name}: plan removed`, "removed");
    }
  }
  const prevModels = new Map(
    prev.models.map((m) => [`${m.id}|${m.tier ?? ""}`, m])
  );
  const nextModels = new Map(
    next.models.map((m) => [`${m.id}|${m.tier ?? ""}`, m])
  );
  for (const m of next.models) {
    const o = prevModels.get(`${m.id}|${m.tier ?? ""}`);
    if (!o) continue;
    for (const field of ["input", "cached", "output", "inputMiss"]) {
      if (o.creditPerM?.[field] !== m.creditPerM?.[field]) {
        push(
          `${m.name}: ${field}-Credits ${fmtInt(o.creditPerM?.[field])} → ${fmtInt(m.creditPerM?.[field])}`,
          `${m.name}: ${field} credits ${fmtInt(o.creditPerM?.[field])} → ${fmtInt(m.creditPerM?.[field])}`,
          "changed"
        );
      }
      if (o.apiPrice?.[field] !== m.apiPrice?.[field]) {
        push(
          `${m.name}: ${field}-API-Preis ${fmtPrice(o.apiPrice?.[field])} → ${fmtPrice(m.apiPrice?.[field])}`,
          `${m.name}: ${field} API price ${fmtPrice(o.apiPrice?.[field])} → ${fmtPrice(m.apiPrice?.[field])}`,
          "changed"
        );
      }
    }
  }
  const prevIds = new Map(prev.models.map((m) => [m.id, m]));
  const nextIds = new Map(next.models.map((m) => [m.id, m]));
  for (const [id, m] of nextIds) {
    if (!prevIds.has(id)) {
      const pricing = modelPricing(m);
      push(
        `${m.name}: Modell hinzugefügt${pricing ? ` (${pricing.de})` : ""}`,
        `${m.name}: model added${pricing ? ` (${pricing.en})` : ""}`,
        "added"
      );
    }
  }
  for (const [id, o] of prevIds) {
    if (!nextIds.has(id)) {
      const pricing = modelPricing(o);
      push(
        `${o.name}: Modell entfernt${pricing ? ` (${pricing.de})` : ""}`,
        `${o.name}: model removed${pricing ? ` (${pricing.en})` : ""}`,
        "removed"
      );
    }
  }
  if (!changes.length) return [];
  const date = new Date().toISOString().slice(0, 10);
  return [
    {
      id: `${vendorId}-${date}`,
      date,
      // Ein Change-Objekt je Ereignis (kein Semikolon-Block): UI und
      // Release-Notes rendern daraus je einen Listeneintrag.
      changes,
    },
  ];
}

/**
 * Kalendertag (YYYY-MM-DD) aus einem Datumsstring; null bei fehlendem/unparsebarem Datum.
 * Zeitzone wie im Repo üblich: UTC (`toISOString().slice(0, 10)` in buildChangelogEntries).
 */
export function changelogDay(dateStr) {
  const m = typeof dateStr === "string" ? dateStr.match(/^(\d{4}-\d{2}-\d{2})/) : null;
  return m ? m[1] : null;
}

/** Dedup-Schlüssel eines Change-Objekts: gleicher Schlüssel → neueste Version gewinnt. */
function changeKey(c) {
  if (c && typeof c.de === "string") return `de:${c.de}`;
  return `json:${JSON.stringify(c)}`;
}

/**
 * Mergt eingehende Changes in bestehende (Dedup per changeKey, neueste Version gewinnt,
 * Reihenfolge: bestehende zuerst, neue hinten; idempotent bei Wiederholung).
 */
export function mergeChangeLists(existing, incoming) {
  const result = [...(existing ?? [])];
  for (const inc of incoming ?? []) {
    const key = changeKey(inc);
    const idx = result.findIndex((c) => changeKey(c) === key);
    if (idx === -1) result.push(inc);
    else result[idx] = inc;
  }
  return result;
}

/**
 * changelog.json mergen: maximal 1 Eintrag pro Tag und Vendor (Changelog-Bremse).
 * Erzeugt ein Lauf Änderungen für einen Tag, für den der neueste vorhandene,
 * nicht-leere Eintrag dasselbe Kalenderdatum hat, werden die Changes in diesen
 * Eintrag gemergt (statt einen neuen anzulegen). Bei fehlendem/unparsebarem
 * Datum des bestehenden Eintrags wird ein neuer Eintrag angelegt.
 * Idempotenz per id bleibt erhalten; leere Einträge werden entfernt.
 * Vorhandene Einträge (z. B. vom Vendor-Modul gepflegt) bleiben erhalten.
 */
export async function mergeChangelog(vendorId, next, prev, opts = {}) {
  const file = opts.changelogPath ?? resolve(repoRoot, "src", "vendors", vendorId, "data", "changelog.json");
  let changelog = (await readJsonSafe(file)) ?? { entries: [] };
  if (Array.isArray(changelog)) changelog = { entries: changelog };
  if (!Array.isArray(changelog?.entries)) changelog = { entries: [] };
  // Leere Einträge entfernen (keine Änderungen → kein Eintrag).
  changelog.entries = changelog.entries.filter((e) => e && Array.isArray(e.changes) && e.changes.length > 0);
  const fresh = buildChangelogEntries(prev, next, vendorId);
  for (const entry of fresh) {
    if (!entry || !Array.isArray(entry.changes) || entry.changes.length === 0) continue;
    const newest = changelog.entries.find((e) => e && Array.isArray(e.changes) && e.changes.length > 0);
    const newestDay = newest ? changelogDay(newest.date) : null;
    const freshDay = changelogDay(entry.date);
    if (newest && newestDay !== null && freshDay !== null && newestDay === freshDay) {
      // Gleicher Tag → in den neuesten Eintrag mergen (Bremse: kein neuer Eintrag).
      newest.changes = mergeChangeLists(newest.changes, entry.changes);
      continue;
    }
    if (!changelog.entries.some((x) => x && x.id === entry.id)) {
      changelog.entries.unshift(entry);
    }
  }
  const seen = new Set();
  changelog.entries = changelog.entries.filter((e) => {
    if (!e || typeof e.id !== "string" || seen.has(e.id)) return false;
    seen.add(e.id);
    if (!Array.isArray(e.changes) || e.changes.length === 0) return false;
    return true;
  });
  await writeJson(file, changelog);
  return changelog;
}
