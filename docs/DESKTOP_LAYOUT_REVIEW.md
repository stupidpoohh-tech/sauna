# PC layout implementation — 2026-12-09

Base: d17ef6f4e30f853e38e5bc8efcc13e97e805f6a8. This already includes place-information commit e34d919 and the prior desktop-brand changes. The user reports the SQL migration is complete; no SQL or RLS changes were made in this work.

## Code review and changes

| Screen | Existing structure observed in code | Change |
| --- | --- | --- |
| Home | Two-row desktop header, large landscape banner, narrow detached search; map/list already split | Shared 68px horizontal header, uncropped 220–250px banner, search inside explorer, 36:64 list/map, 480–600px map |
| Collection | First-collection order by default; four-column desktop grid | Visit count descending by default, original collection number as tie-breaker; 4 columns / 5 at wide desktop; aligned card text and controls |
| Discovery | Existing split popularity/reviews and four-column places | Wider shared container, larger headings, review separators, consistent gaps |
| MY | Profile above narrow two-column ticket/recent section | Profile with ticket on left; recent records on right; compact management links |
| Place detail | Large artwork; price ticket nested after basic information | Compact artwork; basic information and price ticket side by side when prices exist; menu categories in two columns |
| Public profile | 980px container with public ticket and tabs | Wide container, capped ticket width, 4–5-column collection; existing privacy queries retained |
| Calendar | Selected-date records below calendar, monthly summary in narrow sidebar | Selected-date records alongside calendar, above monthly summary |
| Statistics | Existing two-column charts | Standard shared width and larger shared statistic values |
| Wishlist / plans | Existing lists / grids | Standard shared width through route layout; existing actions retained |
| Visit, login, profile and privacy forms | Per-page containers | Shared form-width ceiling (720px) |
| Editor | Bottom horizontal palette, canvas, conditional 320px inspector | Desktop left 220px palette, center canvas, conditional 260px inspector using one existing palette instance |
| Admin | Existing tabs and grid/table editors, stacked JSON preview | Workspace width, larger input spacing, JSON input and preview side by side |

Layout tokens: wide 1360px, standard 1160px, form 720px, workspace 1520px. Desktop styles start at 1024px. Existing mobile navigation and editing events remain; small structural wrapper changes are shared across sizes.

MapLibre's existing ResizeObserver already calls map.resize(), so no map engine change was necessary. Editor canvas/data/undo/save handlers are unchanged.

## Validation

- Cloudflare Pages build and preview deployment succeeded for 0fcc6e6.
- Cloudflare Pages build and preview deployment succeeded for b7ae10b.
- The configured build command is npm run build, which includes both TypeScript projects and Vite.
- Local dependency installation failed with an OS/network EACCES error; local unit/E2E/DB tests were not run.
- Browser inspection was blocked by unavailable in-app browser routing and desktop-control errors / concurrent user input. No actual page render or visual acceptance is claimed.
- Requested desktop sizes (1024×768, 1280×800, 1366×768, 1440×900, 1920×1080, 2560×1440), mobile widths (360, 390, 430), and tablet checks remain unverified.
- No before/after screenshots were produced.
- Login, private records, admin JSON save, editor drag/drop/resize/autosave, and database permissions were not exercised end to end.

## Assets

Existing landscape and pixel assets are reused. The landscape uses its full height with proportional width, aligned right, avoiding crop or distortion. No new asset is required for this implementation. A custom wide banner, if desired later, can use 1536×300px with the left 42% reserved for HTML copy; actual visual validation is still needed.

## Changed files

- src/components/layout/AppShell.tsx
- src/components/ui/index.tsx
- src/components/home/BathhouseExplorer.tsx
- src/components/place/PlaceInformation.tsx
- src/pages/CollectionPage.tsx
- src/pages/HomePage.tsx
- src/pages/MyHomePage.tsx
- src/pages/CalendarPage.tsx
- src/pages/EditorPage.tsx
- src/main.tsx
- src/desktop.css
- docs/DESKTOP_LAYOUT_REVIEW.md

## Outstanding acceptance work

The implementation is not a completed visual QA pass. Confirm all requested resolutions, first-screen information density, long names/numbers, sparse-data layouts, mobile regression, modal focus/scroll, and editor interactions. MY retains the existing plan/floorplan links rather than adding new preview sections. Public profile retains its existing header/tab structure with desktop sizing. No new community features, database schemas, external paid services, or fabricated data were introduced.
