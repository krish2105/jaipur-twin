# 13 — Roadmap

Effort is in focused working sessions with Claude Code, not calendar promises. Each milestone ends with
something you can show.

| Milestone | Phases | You can show | Proves |
|---|---|---|---|
| **M0 Kit** | — | This document set | The plan is specific |
| **M1 Data in hand** | 0–1 | `data/raw/MANIFEST.md`, the real building count for Jaipur | The data exists and is licensed for this use |
| **M2 Baked scene** | 2 | The contact sheet; manifest stats; bytes per building | The city fits in a browser-sized payload |
| **M3 First flight** | 3 | Flying over grey-box Jaipur at 60 fps | Streaming and LOD work |
| **M4 Jaipur 3D** | 4 | The public-quality 3D city: light, facades, forts, pink city, landmarks, About | **The Mumbai 3D equivalent for Jaipur. A complete product on its own** |
| **M4R Jaipur, alive** | 4R | Rain at dusk in Johari Bazaar; click a hospital, a hotel, a flyover; walk a street in 360° | The city reads as a place, and stays honest about what is generated |
| **M5 Model** | 5 | API returning forecasts and simulations for JLF Day 1 | The planning maths holds its invariants |
| **M6 Agent team** | 6 | A mission run with rejected plans, stress tests and a verified explanation | Agents add value without owning numbers |
| **M7 Jaipur Twin** | 7 | The full demo flow, offline | **The EventFlow equivalent for Jaipur** |
| **M8 Proof** | 8 | `docs/metrics.md`, the gate passing | Every claim has a file behind it |
| **M9 Public** | 9 | A public URL | It works for strangers on phones |

## Suggested order if time is short
1. M1 → M4 first, then M4R. A beautiful, honest 3D Jaipur is valuable alone and is the hardest part to fake.
2. Then one scenario end to end (JLF Day 1) through M5 → M7 with code policies only (no live model).
3. Then the agent team, the other scenarios, kiosk mode.

## After the first release
| Step | What | Needs |
|---|---|---|
| R1 | Real metro data: station entries by hour | A request to JMRC |
| R2 | One measured festival evening: manual counts at two bazaar cross-sections | Two people, clickers, permission |
| R3 | Calibrated event overlay for Diwali and Teej | R1 or R2 |
| R4 | Orange Line scenarios as construction advances | Updated map data |
| R5 | Better heights in the Walled City (floor counts mapped by volunteers into OpenStreetMap) | A mapping party; the next Overture release picks it up |
| R6 | Yearly growth time-lapse (2016–2023 height layers) | Pipeline run per year |
| R7 | A second city on the same pipeline (Jodhpur or Udaipur) | Only `config/city.yaml` and landmarks should change |

R5 is worth dwelling on: because the pipeline reads Overture, which reads OpenStreetMap, every floor
count a volunteer adds to the map improves the twin on the next bake. That is the cheapest accuracy
there is, and it improves the public map for everyone.

## What not to do yet
Live camera or phone feeds; per-person microsimulation of the whole city; a native mobile app;
accounts and logins; anything that needs personal data.
