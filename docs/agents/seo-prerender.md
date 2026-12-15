# Provider-Plans — SEO, Prerender, Routing (Details)

Nur lesen, wenn du Prerender, Router, `src/seo.ts`, Routen-Dateien, Hydration oder
Sprach-Routing änderst. Die verbindlichen Kurzregeln stehen in `AGENTS.md`.

## Statisches Pre-Rendering

- `pnpm build` = `tsc --noEmit && node scripts/prerender.mjs`. Das Skript baut zuerst
  den Client, dann die App als SSR-Bundle (`.ssr-build/`, `src/ssr-entry.tsx`, Solid
  `renderToString`) und ersetzt den leeren `<div id="root">` in den HTML-Dateien durch
  das vorgerenderte Markup. Crawler ohne JS müssen Pläne, Preise, Modell-Übersicht
  und Ranking sehen.
- **`base: "/"`** (Custom Domain am Root) → absolute Asset-Pfade, damit auch
  Unterrouten (`/de/`, `/z-ai/`, `/mimo/`, `/ollama/`) korrekt laden.
- **Build-Stempel:** `process.env.BUILD_STAMP` wird einmalig in
  `scripts/prerender.mjs` gesetzt; `vite.config.ts` nutzt ihn für
  `__BUILD_TIME_ISO__` → Client und SSR zeigen denselben „Stand".

## Routen-Dateien (HTTP 200 statt SPA-Fallback)

- `dist/index.html` (en), `dist/z-ai/index.html`, `dist/mimo/index.html`,
  `dist/ollama/index.html`, `dist/de/index.html` (de) sowie
  `dist/de/{z-ai,mimo,ollama}/index.html`; Legal-Seiten
  `dist/{impressum,datenschutz}/index.html` + `/de/…` (eigene Dateien mit HTTP 200,
  aber `noindex,follow`). `dist/404.html` bleibt die leere SPA-Shell (Fallback für
  unbekannte Pfade). Canonical/Sitemap nutzen die Trailing-Slash-Form.
  Kanonische Route-Definitionen: `src/routes.ts` (`ROUTE_PATHS`, `canonicalUrl`).

## Hydration und Client-Zustand

- `src/index.tsx` ruft `hydrate()` (Fallback `render()` ohne Prerender). Der
  Client-Build nutzt `solid({ ssr: true })` → `generate: "dom", hydratable: true`
  (nur so findet `hydrate()` die Server-Marker); der SSR-Build nutzt
  `generate: "ssr"`. `generateHydrationScript()` (re-exportiert aus
  `src/ssr-entry.tsx`) wird pro HTML-Datei in den `<head>` injiziert — ohne
  `window._$HY` wirft `hydrate()` und die Seite bleibt nicht-interaktiv.
- **Synchroner Client-Zustand:** Der beim Prerender als JSON eingebettete
  Vendor-Zustand (`<script type="application/json" id="__VENDORS__">`) wird in
  `src/vendors/embed.ts` synchron rekonstruiert (Formeln via statisch importierte
  Factories) — dadurch passt der Client-Erstrender exakt zum Server-HTML.
  `src/index.tsx` lädt mit `loadAllVendors()` nach, wenn `readEmbeddedVendors()`
  `null` liefert (fehlendes/leeres Script oder Parse-/Hydration-Fehler). Das kann
  auf jeder Route vorkommen, nicht nur im Dev-Server; dazu gehört die leere
  404-SPA-Shell.
- **Keine `Date`/`window`-Abhängigkeit im Rendering** — Server- und Client-Erstrender
  müssen zeichengleich starten.

## Sprach-Routing

- Englisch ist Default unter `/`, Deutsch als echte Subroute `/de/` (je eigenes
  vorgerendertes HTML). Der Pfad ist die Quelle der Wahrheit; gespeicherte Sprache
  (`localStorage lang`), `?lang=de|en` (Alias) und Browser-Sprache werden erst
  **NACH** der Hydration angewandt.
- Client-Erstrender = Pfad-Sprache (`/de…` → de, sonst en). Nach `onMount`:
  `?lang=de|en` (Alias) → kanonische Pfadform via `replaceState`; auf der
  präfixlosen `/` gespeicherte Sprache, sonst Browser-Sprache
  (`navigator.language` beginnt mit `de` → `/de/`), sonst Englisch. `/de/` wird nie
  auf Englisch überschrieben. Der Sprachumschalter navigiert per `pushState`
  zwischen `/` und `/de/` und behält **alle** Query-Params (außer `lang`) + Hash.
  SSR/Crawler sehen auf `/` immer Englisch.

## Head-SEO und Inhalte

- **Head-SEO (build-generiert in `scripts/prerender.mjs`, Client-Update via
  `src/seo.ts:applyHead`):** Title/Description je Route und Sprache, Canonical je
  Datei auf die eigene Sprach-URL, `hreflang` `en`/`de`/`x-default`, `og:locale`
  (`en_US`/`de_DE`) + `og:locale:alternate`, RSS-Autodiscovery (`releases.atom`),
  JSON-LD: Home (`/`) liefert `WebSite` + `ItemList`; Vendor-Routen liefern ein
  `Product` (mit verschachtelten `Offer`-Einträgen) und daneben eine `ItemList`.
  Dazu
  `dist/robots.txt` und `dist/sitemap.xml` (beide Sprach-URLs).
- **Inhalte (server- und clientseitig identisch):** „Was bringt dir der Plan?"
  (`src/components/PlanValue.tsx`), „Modell-Übersicht" (`ModelOverview.tsx`),
  Startseiten-Ranking (`VendorRanking.tsx`).

## Tests

- `tests/seo.test.ts` prüft `dist/` (skip ohne Build); `scripts/smoke.mjs` prüft
  nach dem Build `/`, `/de/`, `/z-ai/`, `/mimo/`, `/ollama/` (jeweils auch `/de/…`)
  (HTTP 200, `<h1>`, JSON-LD, `_$HY`) sowie `robots.txt`/`sitemap.xml` und
  `data/latest.{zai,mimo,ollama}.json` + `CNAME` in `dist/`.
