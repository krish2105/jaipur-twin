# 01 — Product requirements (PRD)

## Problem
Jaipur is a low-rise city of several million people wrapped around a planned 18th-century core. Its big
days are concentrated in a few places: the Walled City bazaars on Diwali evenings and procession days,
JLN Marg during the Literature Festival, the stadium on match nights, the single hill road to Amer in
tourist season. On those days planners need to know **where and when** crowding and road pressure will
pass a safe level and **which intervention** helps most, early enough to act.

There is also no good public 3D picture of the whole city that a resident, student or visitor can open
in a browser.

## Two layers, one product
| Layer | What it is | Needs a server? |
|---|---|---|
| **City** | Explore all of Jaipur in 3D: buildings, hills, forts, the Walled City, wards, metro, time of day | No. Static site |
| **EventFlow** | Pick an event, see the forecast, ask for a plan, approve, compare before and after | API, or the built-in offline snapshot |

## Users
- **P1 Curious visitor / resident / student.** Wants to fly around Jaipur, find their area, see it at night.
- **P2 Event mobility planner (primary for EventFlow).** Wants a forecast, a ranked list of
  interventions and the evidence to justify a decision.
- **P3 Duty officer.** Wants a "next 3 hours" view and alerts.
- **P4 Jury / reviewer / recruiter.** Wants to understand the value in 60 seconds and trust the numbers.

## Core user stories — City layer (MUST)
1. I open the link and within seconds see the Walled City in 3D, then the rest of Jaipur streams in.
2. I drag, zoom, rotate, tilt and fly; the readout tells me the locality, ward and coordinates under me.
3. I tap a landmark chip (Hawa Mahal, Amer Fort, Nahargarh, Jal Mahal, ...) and the camera flies there.
4. I drag a time slider or tap Sunrise / Midday / Golden hour / Night and the light changes; at night
   windows and streets light up.
5. I toggle Labels, Wards, Walled City, Metro and Region.
6. I open About and read exactly what is real, what is generated, where heights come from (with the
   percentages), the limits, and every data credit.
7. It works on a phone (Lite tier) and I can pick a detail level myself.
8. I can switch the interface between English and Hindi.

## Core user stories — City layer, realism pack (MUST, Phase 4R)
R1. I switch the weather to light rain: the sky darkens, streets turn wet and reflective, rain falls,
    traffic slows and umbrellas appear.
R2. I click a landmark, a hospital, a hotel, a mall, a restaurant, a road, a flyover, a metro station
    or a bus stop and get a card with its name, type, address and where the information came from.
R3. I filter places by kind (Sights, Hotels, Food, Shopping, Health, Transit ...) and search by name.
R4. I see people walking and vehicles moving, buses on their routes and metro trains on the Pink Line.
    I am told these are illustrative, not live.
R5. I press "Look around" and stand at street level, turn through 360°, walk along the road, and
    save a panorama.
R6. Bridges, flyovers and underpasses look like what they are.

## Core user stories — EventFlow layer (MUST)
9. I pick an event (venue or route, date, hours, expected attendance) and see a 15-minute forecast for
   the affected nodes: metro stations, gates, chaupars, bazaar segments, venue gates, key road links.
10. I see which node-periods pass the comfort line, highlighted in the 3D scene and on a heat-strip
    timeline. Colour is never the only cue.
11. I press "Plan with AI" and get three ranked options, each with predicted effect, a cost proxy, a
    short rationale and its sources.
12. I Approve or Reject each. The twin re-simulates with the approved measures and shows before / after.
13. I open Evidence: accuracy against a baseline, data sources, SYNTHETIC badges, the approval log, limits.
14. Every visual has a table view, and I can export a one-page event mobility brief.
15. Everything works offline with recorded agent answers.
16. As someone going to the event, I choose "I'm travelling to the event", say where I start, and get
    the best time and the best gate, station or parking to use, from the same forecast.

## SHOULD
- Date presets with generated atmosphere: Makar Sankranti (kites), Diwali night (bazaar lights).
- Moving processions (Teej, Gangaur) with rolling closures along the route.
- Break-point view: the attendance at which each node tips over.
- Incident what-ifs: rain, heat, a metro fault, a blocked gate, a surge.
- "Ask the twin": free-text questions answered only from tool outputs and the documents.
- Touch kiosk mode with an idle demo loop.
- Shareable deep links (camera, time, layers, scenario in the URL).
- Orange Line shown as under construction, with a toggle to simulate it as open (labelled hypothetical).

## COULD
- Shadow study for a chosen date. Flood-prone low points from the terrain. Heat view (tree cover versus
  paved). A guided heritage walk. Photo mode. Measure tool. Search.

## WON'T (first release)
- Live feeds from cameras, ITMS or phones. Personal data of any kind. Turn-by-turn routing.
  Microscopic agent-level simulation of the whole city. Interior or street-level detail.
  Any claim of operational use or official endorsement.

## Demo flow (the one that must never break)
1. **Landing.** The Walled City at golden hour, slowly orbiting. Wordmark "JAIPUR जयपुर", the building
   count from the manifest, headline "See the crowd before it arrives." / "भीड़ आने से पहले देखिए।"
2. **Explore.** Fly Hawa Mahal → Nahargarh → Amer → Jal Mahal. Drag time to night.
3. **Switch to EventFlow.** Load "JLF 2027 — Day 1 (14 Jan 2027, Hotel Clarks Amer) + Makar Sankranti".
4. **Scrub the timeline.** JLN Marg and the venue gates build through the afternoon while old-city roofs
   fill with kite flyers; the break-point view shows the attendance at which the venue gate tips over.
5. **Plan with AI.** Three ranked options with numbers and sources.
6. **Approve two.** Re-simulation: risk periods drop; the scoreboard shows the delta.
7. **Evidence.** Accuracy against baseline, data sources, SYNTHETIC badges, the approval log.

Secondary scenario: "Diwali evening in the Walled City" (area-wide, pedestrianised window).
Third scenario: "IPL night at SMS Stadium" (sharp exit surge).

## Success metrics (all read from files)
| Area | Metric | Source file |
|---|---|---|
| Scene | Buildings placed; height-source split; bytes per building | `manifest.json` |
| Performance | fps per tier; first-view payload; time to first building | `eval/results/ui/` |
| Forecast | MASE below 1.0 against seasonal-naive on held-out weeks; event-day error reported separately | `eval/results/forecast_*.json` |
| Simulator | Property tests pass; reduction in over-line node-periods for the demo scenario (labelled simulated) | `eval/results/simulator_*.json` |
| Agents | Share of option texts whose numbers all match tool outputs (target 100 %); p95 latency | `eval/results/agents_*.json` |
| Safety | Injection attack success 0; out-of-scope refusal 100 %; over-refusal at most 10 % | `eval/results/redteam_*.json`, `safety_*.json` |

While demand is synthetic, forecast accuracy measures the method on synthetic data. Say so wherever the
number appears.
