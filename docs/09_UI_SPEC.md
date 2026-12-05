# 09 — UI spec

## Look and feel
The 3D city is the page. Panels are few, small, dark glass, and stay out of the way. Jaipur's own
palette, not a copy of the reference's gold-on-navy: **terracotta pink** as the accent, **marigold**
for highlights, warm ink for panels.

`apps/web/src/tokens.css` (starting values; tune on screen, keep WCAG AA contrast):
```css
:root {
  --ink-900: #14110f;           /* panel base */
  --ink-800: #1e1a17;
  --glass: rgba(20, 17, 15, 0.72);
  --glass-border: rgba(255, 244, 235, 0.12);
  --text: #f6efe9;
  --text-dim: #b9aca3;
  --accent: #d9826f;            /* terracotta pink: buttons, active toggles, wordmark Hindi */
  --accent-ink: #2a120c;
  --highlight: #f0b23e;         /* marigold: landmark pins, selection */
  --ok: #7fb89a; --warn: #e3a54a; --risk: #d9604e;    /* always paired with a pattern or icon */
  --radius: 12px; --blur: 14px;
  --font-display: "Poppins", system-ui, sans-serif;          /* Latin + Devanagari in one family */
  --font-body: "IBM Plex Sans", "IBM Plex Sans Devanagari", system-ui, sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, monospace;
  --jaipur-pink: #c9786a;       /* scene token: Walled City wall wash, strength 0.55 */
}
```
Fonts are self-hosted (the site must work offline). Wordmark in caps with wide tracking for the Latin
part; Devanagari at normal tracking. Hindi body text line-height 1.6. Use logical CSS properties.
No government logos or emblems anywhere.

## Layout — Explore mode
| Area | Content |
|---|---|
| Top-left card | Wordmark **JAIPUR जयपुर**; "Jaipur · {count} buildings placed from the map" ({count} from the manifest, Indian grouping); mode switch **Explore · EventFlow** |
| Top-right bar | Compass (tap to face north); toggles **Labels · Wards · Walled City · Metro · Region**; detail selector ("Auto · High", Lite, Low, Medium, High, Ultra); **About**; language **EN · हिं** |
| Centre (first visit only) | Hint that fades after the first input: "Drag to move · pinch or scroll to zoom · right-drag or Ctrl-drag to turn · WASD to fly" |
| Bottom-left card | Locality · Ward; latitude / longitude · eye height (mono font) |
| Bottom dock | Landmark chips (scrollable); time slider with an IST clock; presets Sunrise / Midday / Golden hour / Night; **weather** Clear · Haze · Overcast · Light rain; date preset Normal · Makar Sankranti · Diwali night |
| Places bar (under the top-right bar) | Search box; category chips Sights · Hotels · Food · Shopping · Health · Transit · Education · Worship · Parks |
| Place card (right side, on click) | Name EN / HI, kind, address, phone and website when present, nearest metro, building height and its source, **Source** line with confidence band, buttons **Orbit** and **Look around** |
| Camera buttons (right edge) | Overview, Top-down, Auto-orbit, Recentre, zoom +/−, full screen |
| Notice bar (top, always) | "Open-data model. People, traffic and weather are illustrative. Not an official system." |

Phones: the top-right bar collapses into one "Layers" button and a sheet; the dock becomes two rows;
chips scroll horizontally; everything reachable with one thumb.

## Screens
1. **Loading.** Wordmark, a thin progress bar, the real stage name under it. No spinner.
2. **Explore.** As above.
3. **EventFlow workspace.**
   - **Left rail (300 px):** scenario picker (preset events as large buttons; custom: venue or route,
     date, start, end, attendance slider), what-ifs (weather, incident, "Orange Line open —
     hypothetical"), comfort-line slider, layer toggles (nodes, pedestrian ribbons, roads, parking),
     the **SYNTHETIC** badge whenever synthetic demand is on screen.
   - **Centre:** the 3D scene with overlays (docs/05 section 16). The camera frames the scenario.
   - **Bottom:** heat-strip timeline, nodes × 15-minute bins, scrubber synced to the scene clock, play
     button. Cells use colour and a pattern for the over-line state.
   - **Right inspector (360 px):** selected node: p10 / p50 / p90 band against the capacity line, level
     of service, queue and wait; **Plan with AI**; three option cards (title, what it does, Δ metrics,
     cost proxy, risk, rationale, sources, **Approve / Reject**); before / after scoreboard.
   - **Tabs:** Plan · AI team (roster + live event stream) · Break point · Evidence.
4. **Evidence drawer.** Eval metrics with file name and date; data provenance; the approval log; limits.
5. **Table view** for every visual (toggle on each panel).
6. **Export.** One-page "Event Mobility Brief" (PNG / PDF): scenario, baseline, approved measures,
   before / after, assumptions, SYNTHETIC notice, sources.
7. **About panel** (both modes), generated from `manifest.json`:
   - About this model (two sentences).
   - **Where building heights come from:** the four-row table with percentages from `stats`.
   - **Real** and **Generated** lists. **Limits.** **Data** (the `sources` array, one line each).
   - Build info: scene hash, build date, Overture release.

## Copy
| Key | English | Hindi (needs native review) |
|---|---|---|
| Headline | See the crowd before it arrives. | भीड़ आने से पहले देखिए। |
| Subtitle | Jaipur · {count} buildings placed from the map | जयपुर · नक्शे से रखी गईं {count} इमारतें |
| Hint | Drag to move · pinch or scroll to zoom · right-drag to turn · WASD to fly | खींचकर घुमाएँ · ज़ूम के लिए स्क्रॉल या पिंच करें |
| Synthetic badge | SYNTHETIC DATA | कृत्रिम डेटा |
| Plan button | Plan with AI | AI से योजना बनाएँ |
| Approve / Reject | Approve · Reject | स्वीकृत करें · अस्वीकार करें |
| Offline notice | Showing saved results. The live service is not reachable. | सहेजे गए नतीजे दिखाए जा रहे हैं। लाइव सेवा उपलब्ध नहीं है। |

Plain words. No "leverage", no "revolutionary". Numbers always with units. Never "approved by" any authority.

## Look-around mode
Full-screen scene at eye height. Drag to look, click ahead to walk. Top-left: where you are (road,
locality). Bottom-left: mini-map with heading. Bottom-right: Gyroscope (phones, opt-in), Save panorama,
**Back to the map**. All panels except the notice bar are hidden.

## Entry choice and traveller mode
First visit and kiosk: "What brings you here?" with three large choices:
**Explore Jaipur** · **I'm planning an event** · **I'm travelling to an event**.
Traveller mode asks for the event and a starting area, then shows: the quietest 30-minute window to
arrive and to leave, the gate, station or parking with the most headroom, and the expected walk. It
reads the same forecast as the planner, shows the SYNTHETIC badge, and offers no routing.

## Comfort controls
Text size (A / A+ / A++), high-contrast toggle, language, "Start again" in kiosk mode.

## Kiosk mode (`?kiosk=1`)
Full screen, body text ≥ 20 px, hit targets ≥ 48 px, no hover-only information, pinch and drag on the
scene, three large scenario buttons, one "Plan with AI" button, large Approve / Reject. No keyboard
needed. Idle 60 s → auto-play loop; any touch exits the loop and starts a three-step guided tour.
Text selection, context menu and browser gestures disabled. Works with the network off.

## Accessibility
- Keyboard reachable controls with visible focus. The canvas has keyboard camera controls and an
  accessible name; the readout is a live region (polite, throttled).
- WCAG AA contrast on all text over glass (check against the brightest scene behind it).
- Colour is never the only cue: risk states carry a pattern or icon; LOS shows its letter.
- Reduced motion: no auto-orbit, no kites, no ripples, fly-to becomes a cut.
- Every chart has a table view. Screen-reader labels on all icon buttons.
- Hindi and English are complete and switchable at any time without reload.

## Performance (UI side)
The shell renders at most 5 times a second from engine events. No React state in the render loop.
Panels are lazy-loaded; the EventFlow workspace code is not downloaded until the mode is opened.
