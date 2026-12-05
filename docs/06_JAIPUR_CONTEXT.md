# 06 — Jaipur context

What the build needs to know about the city. Facts with a date or a number carry their source in
`docs/SOURCES.md`. Anything marked *(verify)* comes from general knowledge and must be checked against
the map data or a source before it appears in the product.

## 1. The shape of the city
- Jaipur sits at about 431 m elevation on a plain, hemmed in by **Aravalli ridges** to the north and
  east. Nahargarh Fort looks down on the old city from the north-west ridge; Jaigarh and Amer are on the
  ridges further north; Galta lies in the eastern hills; Jhalana's hills and forest are to the south-east.
- The **Walled City** (the "Pink City"), founded in 1727 by Sawai Jai Singh II, is a planned grid of
  nine blocks (chowkris) with broad bazaar streets crossing at public squares (chaupars). It was
  inscribed on the UNESCO World Heritage List in 2019 *(verify year in a source before printing)*.
  Jantar Mantar (2010) and Amer Fort (as one of the Hill Forts of Rajasthan, 2013) are also inscribed
  *(verify)*.
- New Jaipur spreads south and west: C-Scheme, Civil Lines, Bani Park, Raja Park, Malviya Nagar,
  Mansarovar, Vaishali Nagar, Jagatpura, Sanganer, Sitapura (industrial and the exhibition centre),
  Vidhyadhar Nagar and the VKI industrial area in the north-west.
- Main corridors: JLN Marg and Tonk Road (north–south), MI Road (the old city's southern edge),
  Ajmer Road, Sikar Road, Delhi Road through the Amer gap, Agra Road, the ring road.
- Population: 30,46,163 in the 2011 census (city). There has been no census since; unofficial 2026
  projections sit around 45 lakh. Print the census figure with its year, or say "over 40 lakh (estimate)".

## 2. Why Jaipur is not a copy of the Mumbai build
| Mumbai | Jaipur | Consequence |
|---|---|---|
| Coastline, creeks, sea bridges | Landlocked; small lakes (Man Sagar, Maota, Talkatora) | Water is a detail, terrain is the star |
| Hundreds of towers | Mostly 1 to 4 floors; a handful of towers | The satellite height estimate covers nearly everything; the curated list is short and is mostly monuments |
| Hills only in the national park | Ridges with forts above the city | Terrain accuracy, ramparts following slopes, camera collision matter |
| Sea haze | Dust haze in dry months, clear winter light | Warm haze by day; pink stone at golden hour is the money shot |
| Ward letters (A, B, C ...) | 150 numbered wards; chowkris in the old city | Ward layer plus a separate Walled City layer |

## 3. The Walled City (network and character)
Used for the Walled City layer, the pink wash mask and the EventFlow network. Names to match against
the map *(verify spellings and positions in Phase 2; the map is the authority)*:

- **Chaupars (squares):** Badi Chaupar, Chhoti Chaupar, Ramganj Chaupar.
- **Bazaar streets:** Johari Bazaar, Bapu Bazaar, Nehru Bazaar, Tripolia Bazaar, Chandpole Bazaar,
  Kishanpole Bazaar, Gangauri Bazaar, Ramganj Bazaar, Chaura Rasta, Sireh Deori Bazaar (in front of
  Hawa Mahal).
- **Gates:** Chandpole Gate (west), Surajpole Gate (east), Ajmeri Gate, New Gate, Sanganeri Gate,
  Ghat Gate (south side), Zorawar Singh Gate and Gangapole Gate (north side), Tripolia Gate (the palace
  gate on Tripolia Bazaar).
- **Inside:** City Palace, Jantar Mantar, Hawa Mahal, Govind Dev Ji Temple, Chaugan Stadium, Talkatora.
- Three metro stations are under the bazaars: Chandpole, Chhoti Chaupar, Badi Chaupar.

The broad bazaars are about 30 m wide wall to wall and the secondary streets about half that
*(verify by measuring the map)*. Effective walking width is far less once parking, stalls and
verandahs are counted: it is an assumption in `config/network.yaml`, not a measurement.

## 4. Landmarks (fly-to chips and hero models)
Seeds with approximate coordinates are in `config/landmarks.yaml`. The pipeline snaps each to the map.

| Group | Landmarks |
|---|---|
| Walled City | Hawa Mahal, City Palace, Jantar Mantar, Govind Dev Ji Temple, Badi Chaupar, Tripolia Gate, Ajmeri Gate, Sanganeri Gate, Chandpole Gate |
| Forts and hills | Amer Fort, Jaigarh Fort, Nahargarh Fort, Galta Ji |
| Lakes | Jal Mahal (Man Sagar), Maota Lake (below Amer) |
| New city | Albert Hall Museum (Ram Niwas Garden), Birla Mandir, Moti Dungri, Statue Circle, Central Park, Jawahar Kala Kendra, Patrika Gate (Jawahar Circle), World Trade Park |
| Transport and venues | Jaipur Junction, Sindhi Camp bus stand, Jaipur International Airport, Sawai Mansingh Stadium, Hotel Clarks Amer (JLF venue), Jaipur Exhibition and Convention Centre (Sitapura) |
| Views | Whole city, Walled City, Region |

Default chips in the dock (12 + 3): Hawa Mahal, City Palace, Jantar Mantar, Amer Fort, Nahargarh,
Jal Mahal, Albert Hall, Birla Mandir, Patrika Gate, SMS Stadium, Railway Station, Airport, then
Walled City, Whole city, Region.

## 5. Governance and boundaries
- **Jaipur Municipal Corporation (JMC):** one corporation since the 2025 merger of JMC Heritage and JMC
  Greater, with 150 wards. See the caution on the ward file in docs/03 (D9).
- **Jaipur Development Authority (JDA):** the planning authority. Region 2,940 sq km under MDP-2025,
  expanded to about 6,000 sq km in October 2025. Master Plan 2047 is in preparation.
- **Jaipur Metro Rail Corporation (JMRC)** operates the Pink Line. **Rajasthan Metro Rail Corporation
  (RMRCL)**, a joint venture of the Union and State governments, implements Phase 2.
- **Jaipur City Transport Services Limited (JCTSL)** runs city buses.
- **Jaipur Police Commissionerate** (Traffic) issues event traffic plans.
None of these bodies is involved in this project. Do not use their names in a way that suggests otherwise.

## 6. Metro
| Line | Route | Length | Stations | Status |
|---|---|---|---|---|
| Pink Line | Mansarovar – Badi Chaupar | 11.97 km | 11 (8 elevated, 3 underground) | Operational since 2015; Chandpole – Badi Chaupar opened 2020 |
| Pink Line Phase 1C | Badi Chaupar – Transport Nagar | sources differ (2.35 / 2.85 / 3.41 km) | 2 (Ramganj Chaupar, Transport Nagar) | Approved / under construction, depending on the source |
| Pink Line Phase 1D | Mansarovar – Ajmer Road Chauraha | about 1.35 km | — | Planned |
| Orange Line (Phase 2) | Prahladpura – Todi Mod | about 41 km | 36 (PIB) | Cabinet approval 8 Apr 2026; foundation stone 4 Jul 2026; target Sept 2031 |

Pink Line stations, west to east *(verify order against the map)*: Mansarovar, New Aatish Market,
Vivek Vihar, Shyam Nagar, Ram Nagar, Civil Lines, Railway Station, Sindhi Camp, Chandpole,
Chhoti Chaupar, Badi Chaupar.

The Orange Line will pass the airport, Tonk Road, SMS Hospital and Stadium, and Sikar Road (PIB).
That makes it relevant to the JLF and IPL scenarios as a labelled hypothetical ("if Phase 2 were open").

## 7. Events that stress the city
| Event | When | Where | Crowd pattern | Source status |
|---|---|---|---|---|
| Makar Sankranti (kite festival) | 14 January | Rooftops across the old city | All day, dispersed, on roofs not streets; road traffic lighter, markets busy before | Date fixed |
| Jaipur Literature Festival | 14–18 Jan 2027 | Hotel Clarks Amer, JLN Marg | Daytime, steady arrivals, evening exit; venue gates and JLN Marg | Dates and venue confirmed |
| Gangaur | 21–22 March 2026; 2027 date to verify | Procession through the Walled City | Moving procession, rolling closures | 2026 date from a listing |
| IPL home matches | April–May (2026: 25 Apr, 1, 9, 19 May) | Sawai Mansingh Stadium | Evening arrival over 2 hours, sharp exit after the match | 2026 fixtures reported; 2027 unknown |
| Teej | 15 Aug 2026; 2027 date to verify | City Palace → Tripolia Gate → Tripolia Bazaar → Chhoti Chaupar → Gangauri Bazaar → Chaugan | Moving procession in the evening; staged diversions | 2026 route and date reported |
| Diwali week | Dhanteras 6 Nov, Diwali 8 Nov 2026 | Walled City bazaars, MI Road | Evenings for about a week, very dense, pedestrianised windows | 2026 dates reported; 2025 traffic plan reported |
| Tourist peak | October–March | Amer Fort road, Hawa Mahal frontage, Nahargarh road | Morning peak at Amer; single hill road | Annual and daily averages reported |

What the police already do on these days (reported for Diwali 2025 and Teej): no-vehicle windows inside
the Walled City from 6 pm, one-way routes, free e-rickshaw loops (100 vehicles, 6 to 11 pm), parking
outside the walls, staged diversions at named junctions as a procession advances. The intervention
list in `config/interventions.yaml` is built from these real measures.

## 8. Words and names
- Wordmark: **JAIPUR जयपुर**. Subtitle pattern: "Jaipur · {count} buildings placed from the map".
- Hindi interface strings live in `apps/web/src/messages/hi.json` and are marked
  `needs_native_review` until a native speaker has checked them.
- Use the spellings on the map. Common variants to alias: Amer / Amber, Chandpole / Chandpol,
  Chaupar / Chaupad / Chopar, Badi / Bari, Sawai Mansingh / Sawai Man Singh (SMS).
- Numbers in Indian grouping (5,94,244), lakh and crore in Hindi copy, plain thousands in English
  body copy where it reads better.
