# Provider-Plans — Architektur, Formeln, Peak (Details)

Nur lesen, wenn du `src/vendors/*`, Formeln, Peak-Regeln, Feiertagskalender oder die
Vendor-Scraper (`scripts/scrape-*.mjs`, `scripts/lib.mjs`) änderst. Die verbindlichen
Kurzregeln stehen in `AGENTS.md`; hier stehen die ausführlichen Formen und Ausnahmen.

## Architektur

- **`src/vendors/<id>/`** ist ein abgeschlossenes Vendor-Modul (`index.ts`: `VendorModule`,
  `formulas.ts`, `peak.ts`, `i18n.ts`, `data/latest.json`, `data/changelog.json`).
  Vendors heute: `zai` (`/z-ai`), `mimo` (`/mimo`), `ollama` (`/ollama`).
- **`src/vendors/shared.ts`** — gemeinsame Formel-Helfer (`monthlyCredits`,
  `planPriceMonth`, `patternCost`, `patternApiCost`, `usdPerCredit`, `fieldPriceUsd`,
  `requestsPerMonth`). `monthlyCredits`: `creditsMonthly`, sonst
  `creditsWeekly` **Woche × 4**, sonst `null`. Das `Formulas`-Interface ist der
  Vertrag für alle UI-Komponenten.
- **`src/vendors/registry.ts`** — Auflistung aller Module (Übersicht + Routing +
  Header-Nav): `NAV_VENDORS` (`/z-ai`, `/mimo`, `/ollama`) und Lazy-Loader je Vendor.
  `src/index.tsx` nutzt `loadAllVendors()` als Bootstrap-Fallback auf jeder Route,
  auf der eingebettete Vendor-Daten fehlen (typischerweise Dev-Server ohne Prerender).
- **Geteilte UI** (lesen **nie** vendor-spezifische Typen — nur `VendorModule`):
  `src/components/*` (`Header.tsx`, `Hero.tsx`, `PlanTabs.tsx`, `PriceTable.tsx`,
  `PlanComparison.tsx`, `Changelog.tsx`, `Footer.tsx`, `Tooltip.tsx`, `Heading.tsx`,
  `ModelOverview.tsx`, `PlanValue.tsx`, `VendorRanking.tsx`), `src/StartPage.tsx`,
  `src/pages/LegalPage.tsx` (Impressum/Datenschutz), `PeakIndicator` aus `src/peak.tsx`.
- **Router** (`src/router.tsx`): Mini-Router über `location.pathname` + `popstate`;
  interne Links per `<a href>` (Klicks werden abgefangen). Pfade werden normalisiert
  (`/z-ai/` → `/z-ai`, Query/Hash getrennt); `RouterProvider` akzeptiert
  `initialPath` für den SSR-Lauf. Zustand (plan/basis/cycle/lang/theme) über
  URL-Query-Params + `history.replaceState` (pro Vendor-Seite), lang/theme zusätzlich
  in `localStorage`. Sprach-Subrouten: `/` = Englisch (Default), `/de/` = Deutsch.
- **Anfragemuster** kommen gescrapt von `opencode.ai/docs/de/go/` → kommittierter
  Snapshot `src/vendors/stats/opencode-patterns.json` (Offline-Fallback für Builds),
  dazu `fallback-pattern.json` (`scripts/extract-fallback-pattern.mjs`).
- **Embedded Vendor-Zustand:** `src/vendors/embed.ts` rekonstruiert den beim
  Prerender als JSON eingebetteten Vendor-Zustand (`#__VENDORS__`) synchron
  (Formeln via statisch importierte Factories) — Client-Erstrender = Server-HTML.
  `loadAllVendors()` bleibt Bootstrap-Fallback auf jeder Route ohne eingebettete
  Vendor-Daten (typischerweise Dev-Server ohne Prerender).

## Datenquellen

| Quelle | Inhalt | Technik |
|---|---|---|
| `docs.z.ai/devpack/overview.md` + `…/guides/overview/pricing.md` | Credit-Multiplier, 5h/Wochen-Credits, Peak-Zeiten, API-Preise | `scripts/scrape-zai.mjs` (Playwright nur für Subscribe-Preise) |
| `z.ai/subscribe` | Plan-Preise (Monat/Quartal/Jahr — client-rendered) | Playwright; **Fallback auf committete Preise** wenn Browser fehlt; Stub `tests/fixtures/zai/subscribe.html` |
| `mimo.mi.com/docs/…/token-plan` + `…/pay-as-you-go` | Pläne, Credits, Nacht-Rabatt, API-Preise | `scripts/scrape-mimo.mjs` (Cheerio/Markdown) |
| `ollama.com/pricing` | Pro/Max-Preise und Usage-Credits ($60/$300 pro Monat) | `scripts/scrape-ollama.mjs` |
| `opencode.ai/docs/de/go/` | Anfragemuster je Modell (Tokens/Anfrage) | `scripts/extract-patterns.mjs` |

Orchestrator ist `pnpm scrape` (`scripts/scrape.mjs`: Patterns → Fallback → zai →
mimo → ollama); `pnpm scrape:stub` (`scripts/scrape-stub.mjs`) läuft offline gegen
Fixtures für Patterns, Fallback, z.ai, MiMo **und Ollama** und schreibt nach
`data/stub/` (nicht `src/vendors/`).
Die Parser-Kernfunktionen (`parseZaiOverview`, `parseZaiPricing`, `parseZaiSubscribe`,
`parseMimoTokenPlan`, `parseMimoApiPricing`, `parsePatternItems`) sind pur und werden
in Tests gegen diese Stubs geprüft.

## Formeln (je Vendor in `formulas.ts`)

- **Gemeinsamer Rahmen:** Requests/Monat = Monats-Credit-Pool ÷ (Kreditkosten pro
  Anfrage × Phase-Faktor). Preisbasis `list` zeigt planäquivalente USD/1M-Tokens
  unter Berücksichtigung des gewählten Abrechnungszyklus; `full` zeigt Credits/1M
  (jeweils phasenabhängig). Eine `paid`-Basis gibt es nicht.
- **z.ai:** `credits/Tok = multiplier / 10.000`, `creditPerM` = ×1M; Off-Peak-Faktor
  **50 %**; Wochen-Credits × 4 = Monats-Pool.
- **MiMo:** Credits direkt pro Tok, `creditPerM` = ×1M; Nacht-Faktor **0,8×**;
  Monats-Credits direkt. Pattern-Mapping ist umgemappt (`input` → `inputMiss`,
  `cached` → `input`).
- **Ollama:** Credits direkt pro Tok (`creditPerM` = ×1M, Felder
  `input`/`cached`/`output`, Identitäts-Mapping wie z.ai); Monats-Credits direkt
  aus den Plandaten (Pro 60 / Max 300); Off-Peak-Faktor **0,5** (Peak = 2× relativ);
  Flagship-Modell `glm-5.3`.

## Peak-Regeln (datengetrieben, eine Form für die Tracker-Familie)

`PeakConfig` (`src/types.ts`) ist Provider Plans' Laufzeitform. Die Tracker teilen
Kernfelder, aber nicht ein identisches Schema oder dieselben Validierungsregeln.

- **Felder:** `timezone` (IANA, Zone, in der der Wochentag bewertet wird),
  `peak.days`/`peak.windowsUtc` (UTC-Fenster), `offPeak.days`/`offPeak.allDay`,
  optional `holidays`, `phaseFactor`/`phaseLabel`, `effectiveFromMs` (davor kein Peak).
- **`days`-Konvention:** ISO-Wochentage 1=Montag … 7=Sonntag. `peak.days` und
  `offPeak.days` sind disjunkt und ergeben zusammen `{1..7}`. Provider Plans
  verlangt nichtleere `peak.days`, erlaubt aber leeres `offPeak.days` (MiMo).
  OCGO und CC verlangen in ihren Producer-Schemas nichtleere Listen für beide
  Felder; Provider Plans verlangt `effectiveFromMs` (Millisekunden oder null),
  während ihre `effectiveFrom`-Felder optionale Strings sind.
- **Vendor-Werte** stehen ausschließlich in `src/vendors/<id>/peak.ts` und im
  `peak`-Feld von `src/vendors/<id>/data/latest.json`. Aktuell (nur zur Orientierung —
  maßgeblich ist die Datei): z.ai `Asia/Singapore`, Mo–Fr `[[6,10]]` UTC, Faktor 0,5,
  `effectiveFromMs` 2026-07-30; MiMo `Asia/Shanghai`, täglich `[[16,24]]` UTC,
  `offPeak.days: []`, Faktor 0,8; Ollama `UTC`, Mo–Fr `[[12,18]]` UTC, Faktor 0,5.
- **Pflege:** `src/vendors/<id>/peak.ts` ist **handgepflegt** (kein Generator) und der
  Laufzeit-Wert des Clients. Scraper erzeugen den Block im `peak`-Feld von
  `latest.json` über `buildPeakConfig` (`scripts/lib.mjs`); `validateVendorData`
  prüft die generierten Snapshot-Daten, vergleicht sie aber **nicht** mit der
  handgepflegten Runtime-Konfiguration. Diese muss separat synchron gehalten werden.
- **Feiertagskalender:** `src/vendors/holidays.json` ist eine
  **Handpflege-Konfiguration** in diesem Repo (bewusst **kein** `chinese-days`/Generator
  — das ist Aufgabe der Scraper-Repos). `holidays` wird **nur** gesetzt, wenn eine
  **permanente** Vendor-Quelle eine Feiertags-Off-Peak-Regel nennt; dann den Kalender
  `{ dates, coveredThrough }` in `src/vendors/holidays.json` ergänzen und in
  `PeakConfig.holidays` referenzieren. Kein Feiertags-Block aus temporären
  Kampagnen-Hinweisen erfinden. Validierung: `assertHolidayCalendars` (ISO, streng
  aufsteigend, ≤ `coveredThrough`) + Referenz-Check in `assertPeakInvariants`.
- **Auswertung:** `src/peakLogic.ts` (JSX-frei, für Tests/SSR) ist die reine Regel:
  Feiertag → Off-Peak; sonst `peak.days` + UTC-Fenster → Peak; sonst Off-Peak. Das
  Feiertags-/Wochentagsdatum wird **immer in `timezone`** gebildet (`localIsoDate`),
  nie in der Browser-Zone. `src/peak.tsx` ist nur die UI (`PeakIndicator`,
  `usePeakClock`); die Wochentags-Prosa wird aus `days` generiert (`src/peakScope.ts`),
  nicht per `peakWeekendNote` in den Vendor-`i18n.ts` gepflegt.
- **Changelog:** Änderungen an Peak-Regeln/Kalendern erzeugen **kein**
  Changelog-Event (`buildChangelogEntries` vergleicht `peak` nicht) — offen notiert
  in `AGENTS.todo.md`.

## Daten-Commits und Changelog-Bremse

- **Daten-Commits:** `src/vendors/<vendor>/data/latest.json` + `data/history.json` +
  `src/vendors/<vendor>/data/changelog.json` werden bei Änderungen vom CI committet
  (Workflow: `git add data src/vendors`, nur bei Diff).
- **Changelog-Bremse:** max. 1 Eintrag pro Tag und Vendor — Same-Day-Changes werden
  in den neuesten Eintrag gemergt (`mergeChangelog`/`mergeChangeLists` in
  `scripts/lib.mjs`).
