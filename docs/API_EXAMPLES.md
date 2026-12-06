# EventFlow API examples

Run the API locally (needs `make synth` first: it builds `data/processed/network.json` from the map
and the labelled synthetic panel `data/synthetic/node_bin.parquet`):

```bash
make api
```

Every response carries `run_id`, `is_synthetic` and `contract_version`, and a `source` naming the
tool and run that produced its numbers. The same request always gives the same `run_id` and the
same numbers. Demand is **synthetic** (docs/07 section 7.2) until a real feed replaces it, so every
forecast and simulation says `"is_synthetic": true`. Attendance figures in `config/events.yaml` are
assumptions unless a source is given. The contract is `contract/openapi.json`
(`python -m scripts.write_contract` rewrites it; a test fails when it is stale).

The outputs below were recorded on 6 December 2026 (scene `25bf7492b1`, `synth-v1`), shortened
with `jq`.

## Health

```bash
curl -s localhost:8000/healthz
```
```json
{"run_id":null,"is_synthetic":false,"contract_version":"v1","ok":true,"engine_mode":"graph","demo_mode":"offline"}
```

## The network

```bash
curl -s localhost:8000/nodes | jq -c '{run_id, n_nodes: (.data.nodes|length), n_links: (.data.links|length), not_in_map: [.data.not_in_map[].id]}'
```
```json
{"run_id":"nodes-4c0bc01dedf32e33","n_nodes":106,"n_links":161,"not_in_map":["ramganj_chaupar","ghat_gate","surajpole_gate","sireh_deori_bazaar"]}
```
106 nodes snapped to named map features (11 metro stations, 5 gates, 2 squares, 9 bazaar streets,
6 venues, 4 car parks, 69 road links cut from 10 corridors). Four configured names are not in the
map under any spelling and are listed, not guessed.

## Events

```bash
curl -s localhost:8000/events | jq -c '[.data.events[] | {id, date, attendance, is_assumption}] | .[0:3]'
```
```json
[{"id":"jlf2027_d1","date":"2027-01-14","attendance":40000,"is_assumption":true},{"id":"makar_sankranti_2027","date":"2027-01-14","attendance":null,"is_assumption":true},{"id":"diwali2026_evening","date":"2026-11-08","attendance":150000,"is_assumption":true}]
```

## Forecast: background p10 / p50 / p90 and the event overlay

```bash
curl -s -X POST localhost:8000/forecast -H 'Content-Type: application/json' \
  -d '{"event_id":"jlf2027_d1","nodes":["clarks_amer","tonk_road_1"]}' \
  | jq -c '{run_id, is_synthetic, date: .data.date, node: .data.nodes[0].id, p50_at_10: .data.nodes[0].p50[16], overlay_at_10: .data.nodes[0].event_overlay[16]}'
```
```json
{"run_id":"forecast-f581ab2776557bda","is_synthetic":true,"date":"2027-01-14","node":"clarks_amer","p50_at_10":17.95,"overlay_at_10":1404.97}
```
At 10:00 the venue gate sees about 18 people per 15 minutes on an ordinary Thursday (synthetic
background, 20 same-type days of history) and about 1,405 more from the festival (scenario model).

## Simulate the JLF 2027 Day 1 baseline

```bash
curl -s -X POST localhost:8000/simulate -H 'Content-Type: application/json' \
  -d '{"event_id":"jlf2027_d1","detail":"summary"}' | jq -c '{run_id, summary: .data.summary, conservation: .data.conservation}'
```
```json
{"run_id":"simulate-8f4a24ea95209f0c","summary":{"over_line_node_bins":146,"over_line_nodes":["pk_clarks","tonk_road_1","tonk_road_2","tonk_road_6","tonk_road_7"],"excess_person_minutes":0.4,"peak_density":0.332,"peak_load_factor":0.609,"max_wait_min":0.0,"road_pressure_peak":1.65,"parking_overflow":4453.3,"cost_proxy":0},"conservation":{"in":683377.714,"out":683377.71,"inside":0.004,"diverted":0.0}}
```
Over the line: four Tonk Road links (volume up to 1.65 times capacity) and the Clarks Amer car
park, which has no mapped parking at all, so every car overflows. The venue gate itself stays at
level of service B. With `"detail":"full"` the answer has every node's 72 bins.

## An intervention out of bounds is dropped with its reason

```bash
curl -s -X POST localhost:8000/simulate -H 'Content-Type: application/json' -d '{"event_id":"diwali2026_evening","detail":"summary","interventions":[
  {"type":"pedestrianise_zone","params":{"zone":"walled_city","from":"18:00","to":"23:30"}},
  {"type":"wayfinding_redirect","params":{"from_node":"johari_bazaar","to_node":"clarks_amer","share":0.5}}]}' \
  | jq -c '{plan: [.data.plan[].type], dropped: [.data.dropped[].reason], excess: .data.summary.excess_person_minutes}'
```
```json
{"plan":["pedestrianise_zone"],"dropped":["share=0.5 above 0.25"],"excess":393543.5}
```

## Rank options

```bash
curl -s -X POST localhost:8000/rank -H 'Content-Type: application/json' -d '{"event_id":"ipl_sms_evening","options":[
  {"name":"late metro","interventions":[{"type":"metro_boost","params":{"line":"pink","from":"19:00","to":"22:00","headway_min":8,"extend_until":"23:59"}}]},
  {"name":"staggered exit","interventions":[{"type":"staggered_exit","params":{"event":"ipl_sms_evening","spread_minutes":30}}]}]}' \
  | jq -c '[.data.ranked[] | {rank, option, relief, cost_proxy, score}]'
```
```json
[{"rank":1,"option":"late metro","relief":46762.2,"cost_proxy":10.183,"score":46752.0},{"rank":2,"option":"staggered exit","relief":-757.6,"cost_proxy":2.0,"score":-759.6}]
```
The match ends at 23:15 and the metro closes at 22:00 (assumed service hours), so fans who come by
metro cannot get home: running trains until midnight removes that queue. Staggering the exit
pushes more of them past closing time and does slightly worse.

## Break point: attendance at which each node crosses its line

```bash
curl -s -X POST localhost:8000/breakpoint -H 'Content-Type: application/json' -d '{"event_id":"teej2026"}' \
  | jq -c '.data.attendance_at_line | with_entries(select(.value != null and .value > 0)) | {gangauri_bazaar, tripolia_bazaar, tripolia_gate, chaugan, city_palace}'
```
```json
{"gangauri_bazaar":11400,"tripolia_bazaar":11800,"tripolia_gate":20900,"chaugan":31100,"city_palace":31100}
```
Exact for the model (to the nearest 100 spectators), not a prediction of the city.

## Decisions (append-only)

```bash
curl -s -X POST localhost:8000/decisions -H 'Content-Type: application/json' \
  -d '{"run_id":"rank-202670c2d36cdf1a","option":"late metro","decision":"approve","by":"duty officer"}'
```
```bash
curl -s localhost:8000/decisions
```
Each approval or rejection is one line in `data/processed/decisions_log.jsonl`; nothing is applied
without one (CLAUDE.md rule 4).

## Evidence

```bash
curl -s localhost:8000/evidence | jq -c '{suites: (.data.suites | keys), simulator: .data.suites.simulator.metrics}'
```
```json
{"suites":["forecast","height_rule","network","perf","scene","scene_inventory","simulator","synth","ui"],"simulator":{"conservation":1.0,"noop_equality":1.0,"monotonicity":1.0,"bounds":1.0,"determinism":1.0}}
```
