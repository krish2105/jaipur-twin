# What is deployed

Keep this file true: update it with every deploy (docs/15 section 6).

**Public URL: https://jaipur-twin.vercel.app**

| Item | Value |
|---|---|
| Deployed | 7 Dec 2026, Vercel production deployment `dpl_DRzttNLwNx9Ffz72C9y7sdraamq1` (phone street view, decision #120; before it the layout fix `dpl_Cgh3EtUTCELFPCR52m5PsaQWvNUB`, #119, and the first deploy `dpl_3w3NR4xX37HPHEtY5gURJRUG1L5T`) |
| Host | Vercel (Hobby), project `jaipur-twin`, prebuilt static output (`make deploy-vercel`, docs/15 section 1a, decision #118) |
| Code | The commit that adds this file |
| Scene | `25bf7492b1`, baked 6 Dec 2026 04:18 IST, 8,56,203 buildings |
| Overture release | 2026-11-18.0 |
| What is live | The static site only: the City layer and the EventFlow workspace. **No API is deployed.** |
| Demo mode | Offline: EventFlow reads the saved snapshot (`make snapshot`, 5 scenarios) and says so on screen |
| Language model | None. No live model call; the agent options in the snapshot come from the offline code policies |
| Synthetic | All EventFlow demand (labelled SYNTHETIC DATA on screen). People, vehicles, weather, facades and street level are generated (About panel) |

## Smoke test (measured, not estimated)
`npx playwright test -c playwright.live.config.ts` in `apps/web`, results in
`eval/results/live_20261207-0442.json`. Cold cache, Chrome throttled to 20 Mbit/s with 40 ms added
latency on top of the real network to Vercel.

| Check | Desktop 1600x900 | Phone (emulated Pixel 7, desktop GPU) | Budget (docs/05 section 15) |
|---|---|---|---|
| First paint | 1.02 s, 1.06 MB | 1.09 s, 1.06 MB | 3 MB |
| Time to first building | 2.15 s | 2.12 s | 2.5 s |
| Opening Walled City view complete | 3.18 s, 6.04 MB | 2.83 s, 4.75 MB | 12 MB; under 5 s (docs/15) |
| Tier picked by Auto | Medium | Lite | Lite on a phone |
| Console errors (incl. blocked by the security policy) | 0 | 0 | 0 |
| About panel count equals the manifest | Yes | | |
| EventFlow JLF Day 1 on the snapshot, Plan with AI | 2 options, saved-results notice shown | | |

Layout on the live site: `e2e/layout.spec.ts` with `LAYOUT_URL=https://jaipur-twin.vercel.app`
found no overlapping or off-screen panel in 63 views (390 to 1600 px wide; Explore, a place card,
street level, EventFlow with options, Travelling; four in Hindi). On a 390x844 phone at street level
68.6% of the screen is street (68.0% in Hindi), with the map-only panels hidden.

Headers checked with `curl` on the live site: `index.html` and `scene/current.json` no-cache;
`assets/*` and `scene/<hash>/*` immutable for a year; `cache/*` one hour; the content security
policy, `nosniff` and the referrer policy on every response; JSON, JS and `.bin` chunks served with
Brotli (a 66,335-byte chunk arrives as 53,724 bytes); unknown paths return 404.

## Known issues
- **No offline reload.** There is no service worker yet (N-12), so `CLAUDE.md` rule 1 ("offline after
  first load") is not met: a reload without a network fails. Open owner decision: STATUS.md,
  proposed change 2.
- **No live API.** Attendance cannot be changed and only the five saved scenarios exist. Approvals
  made on the public site are not recorded anywhere (there is no API to append to the decisions log).
- The phone figures come from an emulated phone on a desktop GPU, not a real handset.
- Some open-data place names are shown as the map records them, for example one Hawa Mahal entry
  named in Russian and spellings such as "Aamer Fort,Jaipur".
- Hindi text still needs a native speaker's review.
- The Walled City pink wash shows nothing until a Walled City outline is sourced.
- The Vercel project has no Git connection on purpose: pushes do not deploy (decision #118).
