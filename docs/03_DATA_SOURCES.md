# 03 — Data sources

Checked 5 December 2026. Download on your own machine into `data/raw/`. Read and respect each licence.
Paths marked *(verify)* were written from memory, not fetched during research: confirm them in Phase 1.

## Scene data (City layer)

| # | Dataset | Where | Used for | Licence / notes |
|---|---|---|---|---|
| D1 | **Overture Maps** — buildings, building parts, transportation segments, water, land use, land cover, divisions, places | `pip install overturemaps`; `overturemaps download --bbox=W,S,E,N -f geoparquet --type=building -o ...`. Or DuckDB over the cloud GeoParquet. The STAC catalog at `stac.overturemaps.org/catalog.json` names the latest release | Footprints, mapped heights and floor counts, roads, rail and metro, water, boundaries, names | Mixed: OpenStreetMap parts are ODbL; Google Open Buildings and Microsoft ML Buildings parts carry their own open licences. Keep the `sources` column and credit all. Latest release seen: 2026-10-21.0 |
| D2 | **OpenStreetMap extras** via Overpass | Overpass API, bbox query | Things Overture does not carry cleanly: `barrier=city_wall`, `historic=citywall`, `historic=city_gate`, `railway=subway` and `construction=subway`, `place=suburb/neighbourhood/quarter` with `name:hi` | ODbL. Credit "© OpenStreetMap contributors". Be polite: one query per layer, cache the result |
| D3 | **Copernicus DEM GLO-30** | AWS open data bucket `copernicus-dem-30m` *(verify)*; 1° tiles. Region needs N26E075, N26E076, N27E075, N27E076 | Terrain: the Aravalli ridges, the plain | Free with attribution (ESA / Airbus). It is a surface model: forts and dense blocks are partly "in" the terrain. See docs/04 section 5 |
| D4 | **Sentinel-2 L2A** | STAC API `earth-search.aws.element84.com/v1`, collection `sentinel-2-l2a` *(verify)*; search by bbox and date | Ground colour and roof colour | Copernicus open licence, attribution required. Pick 5 to 8 scenes with cloud cover under 5 %, post-monsoon (October to December). Record the dates: they go in the About panel |
| D5 | **Google Open Buildings 2.5D Temporal** | Earth Engine `GOOGLE/Research/open-buildings-temporal/v1`, band `building_height`, year 2023; download options also on the dataset page | Height estimate for buildings with no mapped height | CC BY 4.0 or ODbL (your choice). 4 m effective resolution, 2016 to 2023. Levels off near 100 m. Earth Engine needs a Google account and a registered project |
| D6 | **ESA WorldCover 2021 v200** | AWS open data bucket `esa-worldcover` *(verify)*; 3° tiles N24E075 and N27E075 | Tree cover, shrub, bare ground, built-up, water masks | CC BY 4.0 |
| D7 | **Curated heights** | `config/landmarks.yaml`, field `height_m` with `source_url` | Monuments and the few tall buildings | Each value needs its own source. Leave `null` rather than guess |
| D8 | **Natural Earth / Overture divisions** | In D1 | District and region context for the far ring | As D1 |

## Boundaries and transit

| # | Dataset | Where | Used for | Licence / notes |
|---|---|---|---|---|
| D9 | **Jaipur ward boundaries (150 wards)** | OpenCity: `data.opencity.in/dataset/jaipur-municipal-corporation-wards-map` (KML, source listed as livingatlas.esri.in, plus an official wards map PDF). Republished by Bharatlas (`bharatlas.com/view/wards_jaipur`) as GeoJSON / Parquet | Wards layer, the ward name in the readout | OpenCity lists the KML as public domain; Bharatlas lists ODbL. **Verify which delimitation this is** (title says "Greater Jaipur Nagar Nigam Wards 2024"; the city was merged into one 150-ward corporation in 2025). Label the layer with the delimitation year |
| D10 | **Walled City outline and chowkris** | Derived: polygonise the mapped city wall (D2) and the main bazaar axes | Walled City layer, the pink wash mask, bazaar segments for the network | Derived from ODbL data |
| D11 | **Metro alignments and stations** | D1 + D2. Station names checked against the JMRC / Wikipedia station list | Pink Line (operational), Orange Line (under construction) | ODbL. Orange Line geometry may be missing or partial in the map: if so draw only what is mapped and label it |
| D12 | **Jaipur bus GTFS (unofficial)** | `github.com/reclaimchennai/India_GTFS` (Rajasthan → Jaipur → `bus.zip`): 60 routes, 903 stops, 1,421 trips | Bus stops and routes as network nodes; shuttle options | **No licence stated.** Built by reclaim.city from the Chalo public scheduler. Use to inform the model; do not redistribute the feed; credit the source; drop it if asked |
| D13 | **JDA region boundary** | Overture divisions or OSM relation if mapped; otherwise omit | Region toggle | Do not draw a boundary you cannot source. The region was expanded to about 6,000 sq km in October 2025; older outlines show the 2,940 sq km region |

## Demand and calibration (EventFlow layer)

There is **no open hourly ridership, footfall or traffic-count feed** for Jaipur that this research
could find. So:

| # | What | Where | Used for | Status |
|---|---|---|---|---|
| D14 | Metro daily ridership (totals only) | Wikipedia (55,068 a day, July 2024); Metro Rail News ("around 60,000 a day", 2026) | Scale the synthetic metro panel | Published totals; no station or hourly split |
| D15 | Monument visits | Rajasthan Economic Review 2025-26, Table 6.2 (via a secondary source): Hawa Mahal 18.24 lakh, Amber 18.15 lakh, Nahargarh 12.22 lakh, Jantar Mantar 11.63 lakh domestic visits in 2025. Amer about 6,270 a day (news, May 2026) | Scale the synthetic tourist panel | Find the primary PDF and cite it directly |
| D16 | Congestion benchmarks | TomTom Traffic Index 2025, Jaipur page: 58.7 % average congestion, 29 min 16 s per 10 km, 17.5 km/h rush hour | Calibrate the road model's daily profile | Published summary figures only. TomTom's underlying data is not open |
| D17 | Event facts | `config/events.yaml`, each with `source_url` | Scenario definitions | Attendance figures are assumptions unless sourced |
| D18 | Traffic plans for festivals | News reports of Jaipur Police plans (Diwali 2025 no-vehicle windows and free e-rickshaws; Teej diversions) | Realistic interventions and their bounds | Reported, not official datasets |
| D19 | Synthetic demand | `make synth` | Everything else | Every row `is_synthetic=true`; SYNTHETIC badge in the UI |

Not open, do not imply access: Abhay Command Centre cameras, Smart City ICCC, ITMS counts, telecom
or app location data.

If the team can obtain real data later (JMRC station entries, JCTSL ticketing, Tourism Department gate
counts, Traffic Police counts), `scripts/ingest.py` replaces the synthetic panel node by node and the
`is_synthetic` flag flips per node.

## Possible cross-checks (optional)
- **GHSL built-up height** (100 m grid) as a sanity check on the height raster.
- **GlobalBuildingAtlas** and **3D-GloBFP** as alternative per-building height estimates. Check their
  licences before use; some global height datasets are non-commercial.

## Licence summary for the About panel
The manifest's `sources` array must hold one line per dataset actually used, in this form:
`<layer>: <dataset> <version or dates> (<licence or credit>)`. The About panel prints that array and
nothing else, so a dataset cannot be used without being credited.

## Manifest of raw files
`data/raw/MANIFEST.md`: file name, source URL, download date, coverage, row or pixel count, licence note.

## Privacy
All demand is aggregated to node × 15-minute bin. No device ids, tickets, plates, faces or names are
stored or accepted. This keeps the project outside personal-data processing under the Digital Personal
Data Protection Act, 2023 and the 2025 Rules. Do not join with any personal data.

## Mapping rules for India
Use lawful open sources only and do not add restricted or sensitive attributes. If the project moves
toward higher-accuracy data (drone surveys, sub-metre models), read the Government of India's 2021
geospatial data guidelines first: they set accuracy thresholds and rules that this open-data build
stays well clear of.
