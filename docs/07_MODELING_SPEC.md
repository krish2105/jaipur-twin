# 07 — Modelling spec (EventFlow layer)

Deterministic, typed, tested. The LLM never computes or edits any number in this document.
Every parameter lives in `config/` with a comment saying whether it is sourced or an assumption.

## 7.1 The network
Jaipur's crowding is on streets as much as in stations, so the model is a **graph**, not a list of stations.

**Nodes** (`data/processed/network.json`, built from `config/network.yaml` + the map):
| Kind | Examples | Capacity measure |
|---|---|---|
| `metro_station` | The 11 Pink Line stations | Boardable passengers per 15 min (trains × train capacity × boardable share) |
| `gate` | Ajmeri Gate, Sanganeri Gate, Chandpole Gate, New Gate | Pedestrian flow per 15 min through the effective width |
| `chaupar` | Badi Chaupar, Chhoti Chaupar, Ramganj Chaupar | Standing area × safe density |
| `bazaar_segment` | Johari Bazaar north / south, Tripolia Bazaar, Bapu Bazaar ... | Walking area × safe density, and flow through the cross-section |
| `venue_gate` | Clarks Amer gates, SMS Stadium gates, Amer Fort entry | Flow per 15 min |
| `parking` | Lots outside the walls, stadium parking | Spaces |
| `bus_stop` | Main stops from the GTFS | Buses × capacity per 15 min |
| `road_link` | JLN Marg segments, Tonk Road, MI Road, Amer Road | Vehicles per 15 min (lanes × lane capacity) |

**Edges:** walk links (length, effective width), road links (length, lanes, class), transit links
(line, headway). Walking time = length / walking speed, slowed by density (7.4).

Every node is snapped to a map feature by name. An unmatched name fails the build.

## 7.2 Target panel
`node_bin` table: `node_id × 15-minute bin (Asia/Kolkata)` with `inflow`, `outflow`, `occupancy`,
`is_synthetic`, `source`.

Until real counts exist, `make synth` writes this panel:
- Weekday and weekend shapes per node kind (commute peaks at metro and roads; evening peak in bazaars;
  morning peak at Amer).
- Season factor (tourist season October to March), festival surges from `config/events.yaml`.
- Totals scaled to **sourced** figures only: metro daily ridership (D14), monument daily visits (D15).
  The scaling error is reported. Nothing else is claimed to be calibrated.
- Every row `is_synthetic = true`.

## 7.3 Forecast = background + event overlay
**Background (served):** for each node and 15-minute bin, the p10 / p50 / p90 of the same weekday type
over the trailing weeks, with season and holiday adjustments.

**Background (backtested, not served):** LightGBM quantile models (0.1 / 0.5 / 0.9), global across
nodes. Features: bin of day, day of week, weekend flag, public holiday flag, festival-window flag,
tourist-season flag, node id and kind, lags at 1 day and 7 days, rolling same-bin mean over 4 weeks.
Compared against seasonal-naive in the eval. It is promoted to "served" only if it beats the quantile
background on real data.

**Event overlay (parametric, transparent, labelled "scenario model").** Three event shapes:

*Venue event* (JLF, IPL):
```
trips_in  = attendance × (1 − resident_on_site_share)
arrivals(t)   = trips_in  × N(t; start − lead_in, σ_in)
departures(t) = trips_in  × N(t; end + lag_out, σ_out)          # exit is sharper than arrival
mode split    = { metro, bus, car, two_wheeler, auto_or_cab, walk }   # shares sum to 1, per profile
access node split for a mode: w_n ∝ exp(−walk_minutes(venue, n) / τ)
vehicles on road links = (car / occ_car + two_wheeler / occ_tw + auto_or_cab / occ_auto) routed on
                         shortest paths from the origin zones in the profile
parking demand = vehicles that park, by lot, by the same distance decay
```

*Procession* (Teej, Gangaur): the event has a `route` (ordered node ids) and a head position that
advances at `speed_m_per_min`. Spectators accumulate on route segments ahead of the head and release
behind it. Road links that cross the route close from `close_lead_min` before the head arrives until
`reopen_lag_min` after the tail passes.

*Area festival* (Diwali evenings, market days): a set of nodes receives extra demand over a window with
a plateau profile; visitors circulate (dwell time per segment) rather than arrive and leave once.

Profiles and parameters are in `config/events.yaml` under `profiles`. All are assumptions unless a
comment gives a source. **Calibrate** only when real observations exist; report the calibration error.

## 7.4 Capacity model
**Pedestrians** (bazaar segments, chaupars, gates), per 15-minute bin:
```
density (ped/m²)   = occupancy / effective_area
level of service   = band of density (A..F thresholds in config/network.yaml)
flow capacity      = effective_width_m × max_flow_ped_per_m_per_min × 15
speed              = free_speed × f(density)        # falls with density, zero at jam density
comfort line       = density at the LOS D/E boundary (default)        → "over the line"
danger line        = config value, far below jam density              → hard alert
```
The LOS bands follow the Fruin walkway levels of service and the danger line follows crowd-safety
practice. The numeric thresholds in `config/network.yaml` are **assumptions to verify against the
primary references** before any public claim. Effective area and width subtract parking, stalls and
verandah encroachment by a configurable share.

**Roads** (per link, per bin):
```
v/c    = volume / (lanes × lane_capacity_per_15min × side_friction_factor)
delay  = free_time × (1 + a × (v/c)^b)               # BPR form, a and b in config
pressure band = thresholds on v/c
```
Mixed traffic is handled with passenger-car-unit factors per vehicle type (in config, assumption;
replace with Indo-HCM values once checked). The daily profile is tuned so the modelled city-centre
speed in the evening peak is near the published TomTom rush-hour figure (D16); report the gap.

**Metro** (per station, per bin):
```
trains      = 15 / headway_min(line, bin)
capacity    = trains × train_capacity × boardable_share
load factor = boardings / capacity ;  over the line when > comfort_load_factor
```
`headway_min`, `train_capacity`, `boardable_share` are assumptions until JMRC figures are sourced.

**Parking:** occupancy against spaces; overflow spills to the next lot by distance and adds
circulating vehicles to nearby road links.

## 7.5 Simulator
- Time step 15 minutes over the scenario window (default 06:00 to 24:00).
- **Fluid queue** at every capacity-limited node: what cannot pass in a bin waits and is carried to the
  next bin; waits are reported in minutes.
- Pedestrian circulation on walk links with density-dependent speed. Vehicles on road links with
  BPR delay. Transit boardings limited by capacity.
- Outputs per bin and node: demand, served, queue, wait, density or load factor, band.
  Summary: `over_line_node_bins`, `excess_person_minutes`, `peak_density`, `peak_load_factor`,
  `max_wait_min`, `road_pressure_peak`, `parking_overflow`, `cost_proxy`.

**Invariants (property-tested):**
1. Conservation: people in = people out + people still inside + people diverted (accounted separately).
2. No-op: no interventions returns the baseline exactly.
3. Monotonicity: more capacity never makes that node's band worse; more attendance never makes any
   node's band better.
4. Bounds: no negative flows, densities, queues or waits.
5. Determinism: same request, same config hash → same outputs and the same `run_id`.

## 7.6 Interventions (`config/interventions.yaml`)
Nine typed measures, each with parameter bounds and a cost proxy in relative units.

| Type | Parameters | Effect in the model | Real precedent |
|---|---|---|---|
| `pedestrianise_zone` | zone, from, to | Removes vehicles from the zone's road links; frees effective width for walking; pushes vehicle demand to the perimeter | Walled City no-vehicle windows, Diwali 2025 |
| `one_way_loop` | segments, direction, from, to | Raises effective flow capacity on the segments (no counter-flow); lengthens some walks | One-way routes, Diwali 2025 |
| `erickshaw_loop` | route, vehicles, from, to | Moves people between perimeter parking / stations and the core at vehicles × occupancy × trips per bin | 100 free e-rickshaws, Diwali 2025 |
| `park_and_ride` | lot, shuttle_buses, to_node, from, to | Diverts a share of car trips to a remote lot; adds shuttle capacity | General practice |
| `metro_boost` | line, from, to, headway_min ≥ min, extend_until | Raises metro capacity; can extend service hours | General practice |
| `staggered_exit` | event, spread_minutes | Widens the departure curve | Venue practice |
| `gate_metering` | node, max_flow_per_15min, from, to | Holds a queue upstream to protect a downstream node | Barricading practice |
| `junction_diversion` | junction, diverted_movements, from, to | Closes movements; reroutes vehicles on next-shortest paths | Teej diversions |
| `wayfinding_redirect` | from_node, to_node, share ≤ max | Moves a share of people to a walkable alternative | Signage and announcements |

Each proposal is validated against the bounds before it reaches the simulator; anything outside is dropped.

## 7.7 Break point
`POST /breakpoint`: for the scenario, bisect on attendance to find, per node, the attendance at which
it first crosses the comfort line (to the nearest 100 people). Exact for the model, labelled as such.

## 7.8 Ranking
```
relief = Δ excess_person_minutes (baseline − option)
score  = relief − λ × cost_proxy                      # λ in config
```
Ties broken by Δ `over_line_node_bins`, then by lower `max_wait_min`. An option that only moves the
hotspot (creates a new over-line node) is never ranked first. The top three must be of different kinds.

## 7.9 Validation
- Rolling-origin backtest: 4 folds × 7 days at 15-minute resolution, last fold = test.
- Metrics: MASE against seasonal-naive (same bin one week earlier), sMAPE, 80 % interval coverage.
  Overall, per node kind, and **event days separately**.
- On synthetic data these numbers validate the method, not the city. Every results file carries
  `dataset_version` and `is_synthetic`; every place the number is shown says so.

## 7.10 What would make this real
In order of value: JMRC station entries by hour; Traffic Police junction counts; Tourism Department
gate counts at Amer and Hawa Mahal; JCTSL ticketing; a manual count on one festival evening at two
bazaar cross-sections. Each replaces synthetic rows for its nodes and gives the event overlay
something to calibrate against.
