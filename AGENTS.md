# AGENTS.md

> **Nur Regeln, keine Entscheidungen:** Diese Datei enthält ausschließlich Regeln — Anweisungen, die für jede Arbeit in diesem Repo gelten. Dauerhafte Entscheidungen, Begründungen, Messwerte und Historie gehören nicht hierher, sondern in `docs/`/`features/` bzw. die Projekt-Doku; offene Punkte nach `AGENTS.todo.md`; Erledigtes in die Git-Historie.

## Projektüberblick

Multi-Vendor-Preis-Tracker für Coding-Subscriptions: eine SPA (SolidJS) mit **einer Subseite pro Provider** — z. B. `/` (Übersicht), `/z-ai` (GLM Coding Plan), `/mimo` (MiMo Token Plan), `/ollama` (Ollama Pro/Max). Gleiche Komponenten für alle Vendors, aber **eigene Umrechnungsformeln je Vendor** (Credit-Pools, Peak-/Off-Peak-Abzüge, Bindungs-Boni).

- Repo `all-the-rest/provider-plans`; GitHub-Pages-Custom-Domain **`ai-vendor-price-tracking.all-the.rest`** (CNAME in `public/`).
- Referenz-Vorlagen `~/dev/cc-price-tracker` (Komponenten/Formel-Layer) und `~/dev/ocgo-price-tracker` (Peak-/Lokalzeit-Logik, Pattern-Parser): Übernahme **manuell nach Muster** — kein Copy-Paste-Fork.

## Stack

- SolidJS 1.9 + Vite 8 (`vite-plugin-solid`), TypeScript 7 strict (`tsc --noEmit`), Node ≥ 22.
- Tailwind CSS 4 + daisyUI 5 (`pnpm-workspace.yaml`: `allowBuilds.esbuild: true`/`onlyBuiltDependencies`).
- Scraper: Node ESM (`scripts/*.mjs`, cheerio + zod); z.ai-Plan-Preise per **Playwright** (CI-Image).
- Paketmanager pnpm — `packageManager` in `package.json` ist maßgeblich.
- Tests: `node --import tsx --test` (tsx importiert TS/JSON; `tests/**/*.test.ts`).

## Befehle

```bash
pnpm install          # Lockfile versioniert; esbuild-Build via pnpm-workspace.yaml
pnpm scrape           # Live: alle Vendors + Anfragemuster holen (z.ai-Subscribe per Playwright, Fallback committet)
pnpm scrape:stub      # Offline: alle Parser gegen tests/fixtures → data/stub/ (Verifikation ohne Netz)
pnpm test             # Parser gegen Stubs + Formeln (Vendor-Module)
pnpm dev              # Dev-Server (SPA mit clientseitigem Router)
pnpm build            # typecheck + Prerender (scripts/prerender.mjs) → dist/ (Routen-HTML, 404.html, robots.txt, sitemap.xml, data/latest.<vendor>.json)
pnpm preview          # dist/ lokal serven (deep-link /z-ai testen)
pnpm smoke            # Smoke-Test auf dist/: Artefakte + Assets + Preview-HTTP (/, /de/, /z-ai/, /mimo/, /ollama/ je auch /de/…, robots.txt, sitemap.xml, /data/latest.<vendor>.json) — ohne Browser
pnpm test:e2e         # Playwright-E2E (playwright.config.ts)
pnpm test:screenshots # Playwright-Screenshots (playwright.screenshots.config.ts)
pnpm typecheck        # nur tsc --noEmit
pnpm release          # node scripts/ensure-release.mjs --all
pnpm release:check    # node scripts/check-release-sync.mjs
pnpm release:notes    # node scripts/release-notes.mjs
```

- **Daten-Commits:** `src/vendors/<vendor>/data/latest.json` + `data/history.json` + `src/vendors/<vendor>/data/changelog.json` werden bei Änderungen vom CI committet.
- **Changelog-Bremse:** max. 1 Eintrag pro Tag und Vendor — Same-Day-Changes werden in den neuesten Eintrag gemergt (`mergeChangelog`/`mergeChangeLists` in `scripts/lib.mjs`).

## Referenzen (on demand lesen)

| Aufgabe | Zuerst lesen |
|---|---|
| Vendor-Module, Formeln, Datenquellen/Scraper, Peak-Details, Feiertage | `docs/agents/architecture-formulas-peak.md` |
| Prerender, Routen-Dateien, Hydration, Sprach-Routing, Head-SEO | `docs/agents/seo-prerender.md` |

## Architektur & Formeln (Kurzregeln)

- **`src/vendors/<id>/`** ist ein abgeschlossenes Vendor-Modul (`index.ts`: `VendorModule`, `formulas.ts`, `peak.ts`, `i18n.ts`, `data/latest.json`, `data/changelog.json`); Vendors: `zai`, `mimo`, `ollama`. `src/vendors/shared.ts` hält die gemeinsamen Helfer (`monthlyCredits` **Woche × 4**, falls kein Monatscredit, `planPriceMonth`, `patternCost`, `patternApiCost`, `usdPerCredit`, `fieldPriceUsd`, `requestsPerMonth`); das `Formulas`-Interface ist der Vertrag für alle UI-Komponenten. `src/vendors/registry.ts` listet alle Module (Übersicht, Routing, Header-Nav).
- Geteilte UI-Komponenten lesen **nie** vendor-spezifische Typen — nur `VendorModule`. Anfragemuster: Snapshot `src/vendors/stats/opencode-patterns.json` (Offline-Fallback).
- **Formeln:** Requests/Monat = Monats-Credit-Pool ÷ (Kreditkosten pro Anfrage × Phase-Faktor). Preisbasis `list` zeigt planäquivalente USD/1M-Tokens nach gewähltem Abrechnungszyklus; `full` zeigt Credits/1M-Tokens. Eine `paid`-Basis gibt es nicht. **z.ai:** `multiplier / 10.000` je Token, Off-Peak **50 %**, Wochen-Credits × 4. **MiMo:** Credits direkt, Nacht-Faktor **0,8×**, Monats-Credits direkt. **Ollama:** Credits direkt (Identitäts-Mapping wie z.ai), Monats-Credits direkt, Off-Peak **0,5**. Details + Datenquellen-Tabelle: Referenz oben.

## Peak-Regeln (Kurzregeln)

- `PeakConfig` (`src/types.ts`) teilt die Kernform mit `ocgo-price-tracker`/`cc-price-tracker`, ist aber kein identisches Schema. Provider Plans ergänzt `phaseFactor`/`phaseLabel` und das erforderliche `effectiveFromMs` (Millisekunden oder null); OCGO/CC verwenden optionales `effectiveFrom` als String.
- **`days`:** ISO 1=Montag … 7=Sonntag; `peak.days`/`offPeak.days` disjunkt, zusammen `{1..7}`. Provider Plans verlangt nichtleere `peak.days`, erlaubt aber leeres `offPeak.days` (tägliches Fenster wie MiMo). OCGO und CC verlangen bei ihren Producer-Schemas nichtleere Listen für beide Felder.
- Runtime-Werte stehen in handgepflegtem `src/vendors/<id>/peak.ts`; Scraper erzeugen den `peak`-Block in `latest.json` via `buildPeakConfig` (`scripts/lib.mjs`). `validateVendorData` prüft die generierten Snapshot-Daten mit `assertPeakInvariants`, vergleicht sie aber **nicht** mit der handgepflegten Runtime-Konfiguration; diese muss separat synchron gehalten werden.
- `holidays` **nur**, wenn eine **permanente** Quelle eine Feiertags-Off-Peak-Regel nennt (nie aus Kampagnen erfinden); Kalender `{dates, coveredThrough}` in `src/vendors/holidays.json` (Handpflege, kein Generator) ergänzen + referenzieren. Auswertung in `src/peakLogic.ts` (Feiertag → Off-Peak, sonst `peak.days`+UTC-Fenster; Datum **immer in `timezone`**); `src/peak.tsx` ist nur UI, Wochentags-Prosa aus `days` generiert (`src/peakScope.ts`).
- Peak-/Kalenderänderungen erzeugen **kein** Changelog-Event (`buildChangelogEntries` vergleicht `peak` nicht) — offen in `AGENTS.todo.md` notiert.

## UI-Regeln (daisyUI 5 / Tailwind 4)

- Nur daisyUI-/Tailwind-Klassen; semantische Farben (`base-*`, `primary`, `badge-*`), kein `dark:`.
- Kein `tailwind.config.js` — Tailwind 4: `@import "tailwindcss";` + `@plugin "daisyui";` in `src/index.css`.
- Sprache: **Englisch ist Default** unter `/`, Deutsch als echte Subroute `/de/` (je eigenes vorgerendertes HTML). Der Pfad ist die Quelle der Wahrheit; gespeicherte Sprache (`localStorage lang`), `?lang=de|en` (Alias) und Browser-Sprache werden erst NACH der Hydration angewandt. Theme via `data-theme`.

## SEO / Prerender + Routen (Kurzregeln)

Ausführliche Formen: `docs/agents/seo-prerender.md` (oben). Verbindlich bleiben:

- `pnpm build` = `tsc --noEmit && node scripts/prerender.mjs` (Client + SSR-Bundle `.ssr-build/`, `src/ssr-entry.tsx`); Crawler ohne JS müssen Pläne, Preise, Modell-Übersicht und Ranking sehen. **`base: "/"`** (absolute Assets, sonst brechen `/de/`- und Vendor-Routen).
- **Echte Routen-Dateien mit HTTP 200** statt SPA-Fallback (`/`, `/z-ai`, `/mimo`, `/ollama`, je `/de/…`; Legal `impressum`/`datenschutz` mit `noindex,follow`); `dist/404.html` bleibt leere SPA-Shell. Canonical/Sitemap in Trailing-Slash-Form.
- Hydration nur mit injiziertem `generateHydrationScript()` (`window._$HY`); Client-Erstrender = Server-HTML (kein `Date`/`window` im Rendering), gespeicherte Sprache/`?lang=`/Theme erst **nach** der Hydration, danach URL auf Pfadform normalisieren. `/de/` nie auf Englisch überschreiben; Sprachwechsel behält alle Query-Params (außer `lang`) + Hash.
- Head-SEO je Datei (Title/Description/Canonical/`og:locale`, hreflang en/de/x-default, RSS `releases.atom`, JSON-LD) plus `robots.txt`/`sitemap.xml`; Inhalte server-/clientseitig identisch. Build-Stempel einmalig via `process.env.BUILD_STAMP` → `__BUILD_TIME_ISO__`.

## Arbeitsweise (Orchestrierung + Verifikation)

- **Arbeits-Flow:** pullen → delegieren → unabhängig verifizieren → committen → bei CHANGES REQUIRED amendieren → pushen + CI beobachten. Commit nach **jeder** Verify-Runde unabhängig vom Verdict; Amend nur nach eigenem CHANGES REQUIRED.
- **Unabhängige Verifikation:** Nach jeder Umsetzung prüft ein separater Verify-Agent (frischer Kontext, keine Annahmen) in `~/dev/provider-plans`: `pnpm typecheck`, `pnpm test`, `pnpm scrape:stub`, `pnpm build`, `pnpm preview`-200 plus `/z-ai`/`/mimo`/`/ollama` Deep-Links und `dist/404.html`-Vorhandensein; Stub-Output vs. committete Daten abgleichen.
- **Repo-Gates (muss grün sein):** `pnpm test`, `pnpm typecheck`, `pnpm build`, `pnpm smoke`; `dist/` enthält `data/latest.{zai,mimo,ollama}.json` + `404.html` + `CNAME`; `pnpm preview` liefert 200 für `/`, `/z-ai`, `/mimo`, `/ollama`. Node ≥ 22, pnpm aus `packageManager`.
- **Screenshot-Pflicht:** Jede UI-Änderung mit visueller Wirkung muss permanente Captures in `tests/screenshots/` mitliefern (Manifest-Eintrag oder eigene Capture-only-Spec wie `share-dialog.spec.ts`); ein-/tmp-Skripte sind kein Ersatz. Vor Abschluss `pnpm test:screenshots` für die betroffenen Routen laufen lassen.

## CI/CD (`.github/workflows/provider-plans.yml`)

- Trigger: täglicher Cron (`schedule: "28 20 * * *"` ≈ 20:28 UTC, Safety-Net; Haupt-Scrape zusätzlich per Server-Cron über `workflow_dispatch` möglich) + `workflow_dispatch` + `push` auf `main`. **Kein** `pull_request`-Trigger in diesem Workflow (die `if`-Bedingung des Test-Steps nennt `pull_request`, feuert hier aber nie; PR-Gates laufen über `agent-gates.yml`).
- Pipeline (Container `mcr.microsoft.com/playwright:v1.65.1-jammy`): install (`--frozen-lockfile`, esbuild-approve via pnpm-workspace.yaml) → `pnpm test` (**nur** bei `push`; bei `schedule`/`workflow_dispatch` übersprungen, da der Code unverändert ist) → `pnpm scrape` (z.ai-Plan-Preise per Playwright im Prebuilt-Browser-Image) → `pnpm build` → `pnpm smoke` (bricht ab, bevor kaputte Bundles auf Pages landen) → Commit (`git add data src/vendors`, nur bei Änderung) → `upload-pages-artifact` (dist). `release` (`needs: build`, Checkout `main`, `ensure-release.mjs --all` + `check-release-sync.mjs`) und `deploy` (`needs: build`) sind unabhängige Downstream-Jobs und können parallel laufen.
- `origin/main` dokumentiert als bedingte Regel einen `repository_dispatch` an `ai-10-usd` nur bei aktiviertem Config-Flag und wenn ein Vendor-Plan den **unrabattierten** Preis von ungefähr $10 erreicht. Diese Regel ist im aktuellen `.github/workflows/provider-plans.yml` **nicht verdrahtet** (kein Dispatch-Step).

## Tests

- `tests/zai.test.ts` / `tests/mimo.test.ts` / `tests/patterns.test.ts` — Parser gegen Fixtures; `tests/changelog.test.ts` — Changelog-Logik.
- `tests/formulas.test.ts` — direkte Formel-Assertions nur für z.ai und MiMo. Ollama-Runtime-Peak-Verhalten wird separat in `tests/peak.test.ts` geprüft; die Scraper-Fixtures aller drei Vendors einschließlich Ollama laufen offline über `pnpm scrape:stub` — das ist keine Ollama-Formeltest-Abdeckung.
- `tests/peak.test.ts` — Runtime-Auswertung für z.ai, MiMo und Ollama; zod-/Snapshot-Konfigurationsfälle testen z.ai und MiMo, nicht Ollama. Die Tests vergleichen keine handgepflegten Runtime-Konfigurationen mit Scraper-Ausgaben.
- `tests/seo.test.ts` prüft Prerender-Artefakte in `dist/`; `tests/og.test.ts` liest Metadaten aus dem Quell-`index.html` und erzeugt/prüft `public/share/og.png` — kein OG-Test gegen `dist/`.
- Fixtures sind fixiert — Tests müssen deterministisch laufen.

## Schwester-Projekte (Git-Remotes)

Tracker-Familie (alle unter `all-the-rest/`): `ocgo-price-tracker`, `ai-10-usd`, `cc-price-tracker`, `provider-plans` (dieses Repo, `origin`). Lokale Checkouts als Referenz-Vorlagen: `~/dev/cc-price-tracker`, `~/dev/ocgo-price-tracker`.

```bash
git remote add ocgo-price-tracker https://github.com/all-the-rest/ocgo-price-tracker.git
git remote add ai-10-usd https://github.com/all-the-rest/ai-10-usd.git
git remote add cc-price-tracker https://github.com/all-the-rest/cc-price-tracker.git
```

Vergleichen (read-only, `origin` bleibt unberührt):

```bash
git ls-remote ocgo-price-tracker HEAD
git log --oneline origin/main..ocgo-price-tracker/main --no-decorate | head
```

## Gates

Regeln dieser Ebene. Was nur ein Verzeichnis betrifft, gehört in die
`AGENTS.md` **dieses** Verzeichnisses — sie wird geladen, wenn eine Datei
daraus gelesen wird.

Ein Plan in `docs/plans/` beginnt mit `**Status:** Plan | In Arbeit | Done |
Empfehlung, nicht implementiert`.

Die kanonischen Agent-Regeln laufen über `ratchet` (Preset `agent-rules`):
`ratchet check` vor jedem Commit und in der CI.
