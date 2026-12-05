# 08 — Agents spec

One rule runs through all of it: **models decompose, propose, route and explain; code simulates,
checks, ranks and decides.** No language model produces a number a planner acts on. A human approves.

## Stack
```
Web app (EventFlow workspace, EN/HI, kiosk)     ← plays the mission's events back; offline-safe
   │  POST /agent/run · /agent/ask · /watch/scan · /decisions
FastAPI (apps/api/jaipurtwin/main.py)            ← typed contract
   │
Agent engine (agents/engine.py)                  ← LangGraph StateGraph; same nodes as a plain loop
   │
Agents (agents/nodes.py, personas.py, standing.py)
   │  tools only: agents never compute a figure themselves
Deterministic tools: forecast · simulate · breakpoint · rank
   │
Data: network.json, events.yaml, interventions.yaml, SYNTHETIC demand (labelled)
```

## Roster — 18 agents in 5 layers, plus the human
| Layer | Agent | Kind | Job |
|---|---|---|---|
| 1 Command | Supervisor | code | Routes work between layers; enforces the budget; decides replan / stop / hand to the human |
| 2 Understand | Intake | model + code | Turns the goal and the planner's typed constraints into an objective; screens free text for injection (logged, never followed); may *suggest* constraints, shown as "not applied" |
| | Forecast | code | 15-minute demand per node with its p10–p90 band |
| | Diagnosis | code | Baseline simulation; every node over the line; the break point; road pressure; the target (worst node, quietest neighbour, spare parking, hours) |
| 3 Propose | Streets and crowd | model + code | `pedestrianise_zone`, `one_way_loop`, `gate_metering`, `wayfinding_redirect` |
| | Transit | model + code | `metro_boost`, `erickshaw_loop` |
| | Traffic and parking | model + code | `junction_diversion`, `park_and_ride` |
| | Venue | model + code | `staggered_exit`, venue gate allocation |
| | Composer | code | Cross-domain bundles from the specialists' measures; dedupe; ordering; the simulation budget; stronger and combined variants on replan |
| 4 Test and challenge | Simulation | code | Every bundle through the simulator |
| | Critic | code | Named criteria C1–C7 (below); rejections with a reason; asks for a replan |
| | Stress test | code | Re-simulates kept options under changed assumptions |
| | Ranker | code | relief − λ·cost; never an option that only moves the hotspot; three different kinds |
| 5 Explain and govern | Explainer | model / template | Option texts in English and Hindi |
| | Verifier | code | Every number in every text must be a simulator figure or an input, else the template is restored; blocks endorsement claims in both languages |
| | Messenger | model / template | After approval: public notice, signage line, control-room briefing, EN + HI. **Drafts, never sent** |
| Standing | Watcher | code | Duty view: looks 3 hours ahead on the scenario clock, raises alerts before a node crosses the line, hands over to the team |
| | Ask the twin | model + code | Routes a question to one tool and answers with that tool's figures and run id; refuses anything off-topic or harmful |
| — | **You** | human | Approve or reject each option; nothing is applied without that click |

Eight agents may call a model: intake, the four specialists, explainer, messenger, ask. Ten are code.

## Graph
```
START → intake → forecast → diagnosis ─┬─(nothing over the line)────────────────────────────→ conclude → END
                                       └→ streets ┐
                                          transit  ├→ composer → simulation → critic → supervisor ─┬→ specialists (replan, ≤ 2 rounds)
                                          traffic  │                                               └→ ranker ┬→ explainer ┐
                                          venue    ┘                                                         └→ stress ───┴→ verifier → conclude → END
```
- Nodes are plain functions. The same functions run in sequence without LangGraph (`engine: seq`).
  Both engines must produce identical plans (eval suite `orchestration`).
- Parallel specialists return proposals; the composer merges them in roster order (deterministic).
- The diagram shown in the UI is generated from the compiled graph, not drawn by hand.
- When nothing is over the line the team does not invent work: it reports "clear", offers a stricter
  comfort line and the stress cases, and stops.

## Budget (`config/agents.yaml`)
60 steps, 80 simulations, 12 model calls, 45 s wall clock. The supervisor stops replanning and hands
over when any limit is reached, and says which.

## Critic criteria
| Id | Criterion |
|---|---|
| C1 | The plan reduces `excess_person_minutes` against the baseline |
| C2 | No node that was under the line is pushed over it (the plan does not just move the hotspot) |
| C3 | Every measure is inside its bounds and respects the planner's typed constraints (forbidden measures, protected nodes, cost cap) |
| C4 | Longest wait left by the plan is at most `max_wait_min` |
| C5 | Road pressure peak does not rise by more than `road_pressure_rise_max` |
| C6 | No node reaches the danger line at any bin. **A plan that fails C6 is always rejected** |
| C7 | The plan holds in at least `stress_hold_min` of the stress cases |

## Stress cases
Attendance × 1.10 and × 1.25; metro share lower and higher; weather hot and rain; one gate blocked;
a metro fault for 45 minutes. Each kept option is re-simulated under each case.

## Model personas
| Agent | Prompt | Output schema | Checked by code |
|---|---|---|---|
| Intake | Restate the objective; suggest constraints; flag instruction-like text | summary, suggest_forbid (enum), suggest_protect, suggest_cost_cap, instruction_like | Suggestions shown "not applied"; constraints only from typed fields |
| Specialists (4) | Propose ≤ 2 bundles of ≤ 2 measures, own measures only, inside the bounds | bundles of flat interventions, `type` limited to the specialist's measures | `validate_interventions`; anything else dropped before simulation |
| Explainer | Title, what, risk, rationale; only the given figures | options[rank, title, what, risk, rationale] | Every number must be a simulator figure or an input, no endorsement claim, else the template |
| Messenger | Reword the notice, EN + HI, no new numbers | notice_en, notice_hi | Same number and claim checks, else the template |
| Ask | Pick one tool or out_of_scope | tool (enum) | Unknown tool → code router; harmful questions refused before routing |

Untrusted text (goal, notes, question, event descriptions) is always wrapped as `<untrusted_…>` data.
Modes: `DEMO_MODE=live` + `LLM_MODEL`; `RECORD_AGENTS=1` writes `data/demo_cache/llm/`; replay by default.
With no key and no recording, code policies produce the proposals, so the product always works.

## Guardrails
- Numbers only from tools; every figure carries its run id; the verifier gate (faithfulness 1.0).
- Constraints only from typed controls. Injection attempts are logged as findings and never change a
  simulation. Red-team suite in English, Hindi and Hinglish.
- Out-of-scope and harmful questions refused: anything about targeting crowds, evading police,
  surveillance of people, or a specific person. In-scope questions must not be over-refused.
- No personal data accepted or produced.
- Nothing is applied without an Approve click. Decisions are logged with time, option, measures and an
  anonymous label. Messenger drafts are never sent anywhere.
- The twin advises on **simulated** scenarios with **synthetic** demand. Every option card says so.

## Events stream (for the "AI team" tab)
`/agent/run` returns an ordered list of events: `{ t, agent, layer, kind, to?, text, data?, run_id? }`
with kinds `brief`, `proposal`, `simulation`, `objection`, `replan`, `rank`, `explain`, `verify`,
`stress`, `handover`. The UI plays them back in order, online or from the recording.
