# 12 — Risks, mitigations, integrity

## Risks
| Risk | Impact | Mitigation |
|---|---|---|
| Building coverage is patchy in outer Jaipur (machine-derived footprints, missing new colonies) | Gaps or blobs at the edges | Overture already merges OSM, Google and Microsoft footprints; show the contact sheet; state coverage in Limits |
| Most heights are estimates | Skyline reads flatter or lumpier than reality | Publish the split; curated heights for landmarks; "tap a building" shows its height source |
| Satellite height estimate levels off near 100 m | The few towers read short | Curated list with sources for tall buildings; say so in Limits |
| DEM is a surface model | Bumpy ground in dense areas; forts partly baked into terrain | Median smoothing on flat ground only; building base = minimum under footprint; inspect Amer and Nahargarh by eye |
| 10 m imagery blurs up close | Streets look soft | Detail noise near camera; AO; say so in Limits |
| Ward file may be the pre-merger delimitation | Wrong ward names | Verify before labelling; print the delimitation year on the layer |
| Orange Line geometry not mapped | Empty layer | Draw only what is mapped; label "under construction"; never invent an alignment |
| No real demand data | EventFlow numbers are not about the real city | SYNTHETIC badge everywhere; calibrate only to sourced totals; list "what would make this real" |
| Capacity thresholds wrong | Misleading risk bands | All thresholds in config with a verify flag; cite the primary reference before any public claim |
| LLM invents numbers | Loss of trust | Verifier node; faithfulness eval = 1.0; templates as fallback |
| Prompt injection through event text | Unsafe or silly plans | Text never changes a simulation; constraints are typed; red-team suite |
| Scene too heavy for phones | Site unusable for most visitors | Lite tier, far LOD, strict budgets, measured on a real mid-range phone |
| A file over 25 MiB or too many files | Deploy fails | `validate_scene.py` checks both |
| Bus GTFS has no licence | Takedown request | Use to inform the model only; do not redistribute; easy to remove |
| Someone reads the twin as an official tool | Reputational and safety risk | No endorsement language; "simulated scenario" on every option; no emblems |
| Copying the reference | Legal and ethical | Clean-room rule; own formats, own shaders, own models, own palette |
| Hindi copy wrong or awkward | Credibility | `needs_native_review` flag until checked by a native speaker |
| "Ultra-realistic" expectation exceeds what open data allows | Disappointment, overclaiming | The realism ladder in `docs/16` section 0; promise L2, offer L3 at hero spots only |
| Machine-collected places are wrong or closed | A card shows a wrong hospital or hotel | Confidence filter and band on the card; source line; Limits entry; easy report link |
| Generated people read as stereotypes | Offence, credibility | Generic everyday dress, no markers used as costume, reviewed by someone from Jaipur |
| A generated view is mistaken for a photograph | Misinformation | Watermark on every exported panorama; notice bar |
| Pitching "a digital twin of Jaipur" to a state that owns one | Dismissed in the first minute | Lead with crowd rehearsal; see `docs/17` |
| Realism features wreck phone performance | Unusable for most visitors | Zero budgets at Lite; re-measure fps with everything on |

## Integrity rules
1. **Label synthetic data and assumptions everywhere:** data files, UI badges, exports, README, pitch.
2. **Real versus generated** is stated in the About panel and matches what the code does.
3. **No endorsement claims.** "Designed for" / "aligned with" the needs of city planners. Never
   "used by", "approved by", "in partnership with" Jaipur Police, JMC, JDA, JMRC, RMRCL, JCTSL, the
   Tourism Department or the Government of Rajasthan. No emblems, no logos.
4. **No invented facts.** Dates, capacities, heights, counts and ridership need a source URL or stay
   `null` with `verify: true`.
5. **Credit every dataset** used, in the form its licence asks for. The About panel prints the
   manifest's `sources`; nothing is used without being listed.
6. **Clean-room.** The Mumbai 3D site was studied from the outside for ideas. Its code, shaders, binary
   data and models are not to be fetched, read or reused. Credit it as an inspiration if you wish; do not
   imply a connection.
7. **No personal data.** Aggregated node × 15-minute bins only. No device ids, plates, faces, tickets.
8. **Crowd safety is serious.** The twin is a planning aid on simulated scenarios. It must never be
   presented as a live safety system, and the "ask" agent refuses questions about harming, targeting
   or evading.
9. **Report honestly.** Worse-than-hoped numbers are printed as measured.
10. **Generated people, vehicles and weather.** No real individuals, logos, brand names or number
    plates. No ratings, reviews, prices or photographs from commercial map services. No official
    classification (such as a hotel's star rating) without a source for that place.
11. **Captures need permission.** Photographs, video or drone footage of monuments are used only with
    the custodian's permission and with people and number plates removed.

## Licences at a glance
| Data | Licence / condition | What you must do |
|---|---|---|
| OpenStreetMap (direct and inside Overture) | ODbL 1.0 | Credit "© OpenStreetMap contributors"; share-alike applies to derived databases |
| Overture Maps | Per theme: ODbL for OSM-derived parts, permissive open licences for others | Credit Overture Maps Foundation and the upstream sources; keep the release id |
| Google Open Buildings (footprints, 2.5D heights) | CC BY 4.0 or ODbL | Attribute Google Research Open Buildings |
| Microsoft ML Buildings (inside Overture) | Open licence | Attribute as part of the Overture credit |
| Copernicus DEM GLO-30 | Free use with attribution | Credit ESA / Airbus as the licence text specifies |
| Sentinel-2 | Copernicus open data terms | "Contains modified Copernicus Sentinel data [year]" |
| ESA WorldCover 2021 v200 | CC BY 4.0 | Attribute ESA WorldCover |
| Ward boundaries | Public domain (OpenCity) / ODbL (Bharatlas) | Credit the source you downloaded from |
| Bus GTFS (unofficial) | None stated | Do not redistribute; credit; remove on request |
| Wikipedia text and figures | CC BY-SA | Cite; do not paste long passages |

This table is a working summary, not legal advice. Read each licence before publishing.

## Before showing this to an official body
- Read `docs/17_RAJASTHAN_GOV_BRIEF.md` section 1. The state already owns a 3D model of Jaipur.
- Show the Evidence drawer first. It is the strongest slide.
