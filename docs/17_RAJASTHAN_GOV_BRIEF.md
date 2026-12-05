# 17 — Rajasthan government: need, fit and route

Researched 5 December 2026. Links in `docs/SOURCES.md`. Items marked **(2nd)** there are secondary
sources: read the primary document before quoting a figure to an official.

## 1. The short answer

**Does the Rajasthan government need this type of project? Partly. Read this before pitching.**

- **It already owns a 3D digital twin of Jaipur.** The Department of Information Technology and
  Communication (DoIT&C), through RajCOMP Info Services (RISL), awarded a "3D City" project for
  Jaipur in 2018 (reported at over ₹180 crore, about 3,000 sq km, built on Dassault Systèmes'
  platform with aerial, road and backpack survey), and expanded it in 2022 (a further order reported
  near ₹25 crore). The state's investment brochure lists it as an existing asset used for planning,
  emergency planning and visualisation. Published use-case videos include CCTV coverage planning,
  elevated-road visualisation, foot overbridges, rainwater and solar potential, and wind simulation.
- **So "we built a 3D model of Jaipur" is not a need.** Pitched that way, the project looks like a
  student copy of something the state paid crores for, with survey-grade data you do not have.
- **What is a real, evidenced need: predicting and managing crowds.** The State Disaster Response
  Force's own 2026 presentation on crowd control lists "AI-based crowd management", "crowd density
  prediction" and "heat map generation" as directions, cites the Khatu Shyam Ji stampede of
  8 August 2022 (three dead), and refers to a Police Headquarters SOP dated 24 April 2026. The
  Director General of Police ordered security audits of all major tourist and religious sites
  (naming Khatu Shyam Ji and Salasar Balaji) to be completed by 30 September 2026.
- **And there is policy pull.** The Rajasthan AI/ML Policy 2026 (Cabinet approval 30 December 2025,
  launched 6 January 2026) names infrastructure planning and tourism among its use cases. The
  2026-27 budget funds an Intelligent Traffic Management System (2,000 cameras, ₹100 crore), a Drone
  Policy with a State Drone Cell and an AI/ML data repository, a Geo-Spatial Policy and AI Centres of
  Excellence.

**Position Jaipur Twin as the missing layer, not as the twin:** a lightweight, public, open-data
"what will the crowd do, and what should we do about it" planner that runs in a browser, explains
itself, keeps a human in charge, and could sit beside (or be fed by) the state's own 3D City and
camera systems.

## 2. What the state has, and the gap

| The state has | What it does | What it does not obviously do |
|---|---|---|
| 3D City Jaipur (DoIT&C / RISL) | Survey-grade 3D GIS for departments: plan, visualise, analyse | Forecast event crowds; test interventions; public browser access. *Not verified: ask them* |
| RajDharaa (state GIS) | Base maps and departmental layers | Event mobility |
| Abhay Command Centres, Smart City ICCC, ITMS cameras | See what is happening now | Say what will happen at 19:00 next Saturday, or compare three plans before the day |
| Police SOPs, barricades, diversions, free e-rickshaws | Proven measures on the ground | A way to size them in advance and show the expected effect |

The gap is **prediction and rehearsal**, plus **communication**: a picture a control room, an event
organiser and the public can all read. A 2026 report on a near-stampede at another Indian festival made
the same point: cameras detected density, but intervention on the ground lagged. Detection is not planning.

Do not claim the state lacks these capabilities. You have not seen inside their systems.
Ask: "How do you size a no-vehicle window today?" and listen.

## 3. Where the need is strongest (outside Jaipur city too)

| Place | Why | Notes |
|---|---|---|
| Khatu Shyam Ji (Sikar) | 2022 stampede; repeated very large melas | A pilgrimage town: queue, parking and approach-road problem. The same pipeline can bake Khatu from `config/city.yaml` |
| Jaipur Walled City | Diwali evenings, Teej and Gangaur processions | Police already use no-vehicle windows and one-way routes |
| Salasar Balaji, Pushkar, Ajmer Urs, Nathdwara, Ranthambore Ganesh mela | Named or implied in audit and SDRF material | Verify each before naming it in a pitch |
| Large private gatherings (kathas, concerts) | Police have stopped events for inadequate crowd arrangements | Organisers need a plan they can show the police |
| Monuments in season (Amer, Hawa Mahal) | Rising footfall, limited parking and one hill road | Tourism Department interest |

A strong pitch offers **one Jaipur scenario and one pilgrimage-town scenario**.

## 4. Policy hooks you can cite

| Hook | What it says | Why it helps |
|---|---|---|
| Rajasthan AI/ML Policy 2026 | Responsible, ethical AI in public services; use cases include infrastructure planning and tourism | Your design rules (numbers from code, human approval, labelled synthetic data) are the policy's language made concrete |
| Budget 2026-27 | ITMS with 2,000 cameras (₹100 crore); Drone Policy and State Drone Cell with an AI/ML data repository; Geo-Spatial Policy; 'Marudhara Rajbhoomi Digital Atlas'; two AI Centres of Excellence | Shows money and intent in exactly this area |
| Police SOP of 24 April 2026 and the security-audit order | Crowd management is an active priority | Timing |
| AVGC-XR Policy 2024 | Production incentives for AR/VR and immersive projects (reported up to ₹50 lakh for eligible projects) | The 3D city and look-around mode may qualify. Read the eligibility rules |
| iStart Rajasthan | Registered startups can receive government work orders without a tender up to a limit (reported ₹25 lakh, up to six orders a year); innovation challenges with larger direct orders | The realistic procurement door for a small team |
| NAKSHA (national) | Drone-based 3D GIS of 152 towns with the Survey of India | The country is moving to 3D urban data; your pipeline is a viewer and planner for it |
| Jaipur Master Plan 2047, JDA region doubled | Planning for a far larger region | A public 3D picture helps consultation |

## 5. Who to talk to

| Body | Why | Ask for |
|---|---|---|
| DoIT&C / RISL | Owns 3D City, RajDharaa, iStart, the AI policy | A demo slot; whether a public layer over 3D City is wanted; iStart registration |
| Jaipur Police Commissionerate (Traffic) | Writes the festival traffic plans | One past plan and its outcome, to calibrate; feedback on the intervention list |
| SDRF / Disaster Management and Relief | Crowd-control initiatives, AI use cases | A pilot at one mela |
| Devasthan Department and temple trusts | Run the pilgrimage sites | Site maps, queue layouts, entry counts |
| Department of Tourism; Archaeology and Museums | Monument footfall, visitor experience | Gate counts; permission for captures |
| JDA, JMC, Jaipur Smart City Limited | Planning, wards, ICCC | Ward data in GIS form; ICCC counts |
| JMRC, JCTSL | Metro and bus | Station entries by hour; official GTFS |
| MNIT Jaipur, IIT Jodhpur and similar | Academic route to data and credibility | A joint pilot or evaluation |

## 6. A realistic route

1. **Finish M4 and one EventFlow scenario** (docs/13). Officials respond to something they can click.
2. **Get a first-hand read on 3D City.** Watch the state's published use-case videos. Note what yours
   does that theirs is not shown doing. Never disparage it.
3. **Pick the smallest useful pilot:** "Diwali evenings in the Walled City: rehearse the no-vehicle
   window and the e-rickshaw loop" or "Khatu Shyam Ji Ekadashi: parking and queue build-up".
4. **Eligibility.** iStart benefits are for startups registered in Rajasthan under its rules. A
   student team based outside India would need an Indian entity, a Rajasthan-based partner, or an
   academic collaboration. Check the current rules on the iStart portal before assuming anything.
5. **Show up where the department is listening.** The state's flagship technology event (DigiFest,
   held 4–6 January 2026 at JECC with a 36-hour AI hackathon) and iStart challenges are the obvious
   stages. Dates for the next edition were not found: check.
6. **Offer data terms they can accept:** hosting in India, no personal data, aggregated counts only,
   open formats, the state keeps its data, every number traceable.
7. **Ask for data, not money, first.** One evening of gate counts makes the model real (docs/07, 7.10).

## 7. The one-page pitch (outline)

- **Problem:** crowd days are predictable, yet plans are sized by experience. One line on Khatu 2022.
- **What it is:** "Rehearse the day before the day." Pick the event, see where and when it will
  pass the comfort line, compare three plans, approve, brief.
- **Demo:** Diwali evening, Walled City: baseline → no-vehicle window + one-way loop + e-rickshaws →
  before and after.
- **Why trust it:** numbers from a tested simulator, never from a language model; a human approves;
  synthetic data is labelled; every figure names its source.
- **What we need:** one data set, one named officer, eight weeks.
- **What it is not:** not surveillance, not a replacement for 3D City or the ICCC, not live control.
- **Fit:** AI/ML Policy 2026; the April 2026 SOP; the security-audit order.

## 8. Risks specific to this route

| Risk | Mitigation |
|---|---|
| "We already have a digital twin" | Lead with crowd rehearsal, not 3D. Offer to run on their base data |
| Established vendors in the room | Be the small, fast, open pilot; partner rather than compete |
| No data shared | Design the pilot around one manual count you can do yourselves with permission |
| Procurement takes quarters | Aim for a no-tender pilot order or an academic MoU first |
| Overclaiming | The honesty rules in `CLAUDE.md` apply to every slide. "Designed for", never "used by" |
| Crowd safety liability | Planning aid on simulated scenarios; never present as a live safety system |
| Data residency and privacy | India-hosted deployment option; no personal data; DPDP-aligned by design |
| Team eligibility | Resolve the entity and partner question before the first meeting |

## 9. Things not verified (do not state as fact)
- What 3D City currently does for events, and whether the public can access any of it.
- Current iStart limits and eligibility (figures above are from 2023–2024 reporting).
- The full text of the 24 April 2026 police SOP.
- Dates of the next DigiFest.
- Any footfall figure for a specific mela.
