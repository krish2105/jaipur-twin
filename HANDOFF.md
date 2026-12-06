# HANDOFF

For whoever continues this work: the owner on another machine, a teammate, or an AI assistant on a
different account. Read `CONTEXT.md` first (what and why), then `STATUS.md` (where things stand).
This file is the "how to pick it up".

## 1. Where things stand
Phases 0 to 7 are done: data fetched, scene baked, and the 3D city
streams in the browser (`make web`) with light for any hour, weather and rain, facades, shadows,
water, trees, generated vehicles and people (umbrellas in rain), metro stations and trains that
stop at them, walls, landmark models, clickable places, roads and bridges with cards and search,
a street-level look-around with 360° image export, labels in English and Hindi and an About panel.
The EventFlow model, API (Phase 5) and agent team (Phase 6) run on synthetic demand, offline by
default: `make synth`, then `make api`; `make eval` runs every suite and the gate. The EventFlow
workspace (Phase 7) is in the web app; `make snapshot` saves the API answers it needs offline. Baked scenes are not in the repo:
after `make fetch`, run `make scene` and `make scene-check` (about two minutes). The repo is public at
`https://github.com/krish2105/jaipur-twin`. `STATUS.md` has the measured results and the
remaining work.

Raw data is never in the repo. On the owner's machine it is in `data/raw/` and `make fetch` skips it.
On any other machine `make fetch` downloads everything from the start (1.4 GB on disk).

## 2. Next action

**2a. Get the code.**
```bash
git clone https://github.com/krish2105/jaipur-twin.git
```
```bash
cd jaipur-twin
```
```bash
make install
```
On the owner's machine the folder already exists (`jaipur-twin-kit`): skip the clone and run
`make install` there. Before any git command, check you are inside the project:
`git rev-parse --show-toplevel` must print the project folder, never your home folder.

**2b. Continue building (any Claude account, or another assistant).** Open Claude Code in the folder:
```bash
claude
```
Then paste this as the first message. It does the proof phase (Phase 8):

```
Read CONTEXT.md, STATUS.md, HANDOFF.md and CLAUDE.md, then docs/11_EVAL_PLAN.md,
docs/05_RENDERING_SPEC.md section 15 and docs/09_UI_SPEC.md "Accessibility".
Phases 0-7 are done. If data/processed/network.json, data/synthetic/node_bin.parquet or
apps/web/public/cache/ is missing, run make synth, make eval and make snapshot first.
1. Do Phase 8 from MASTER_BUILD_PROMPT.md: make eval and make ui-test (it includes the a11y
   probe), then python scripts/report_metrics.py --out docs/metrics.md --json docs/metrics.json,
   the performance pass, the accessibility fixes, and the README project section with numbers
   only from docs/metrics.json or manifest.json.
2. Check that python -m eval.gate passes and that no number lacks a source.
3. Update STATUS.md and docs/14_DECISIONS.md, then commit and push.
Git rules: commit as me, no Co-Authored-By line, no "Generated with" line, no session link.
Stop after Phase 8's acceptance checks.
```

After each phase passes its acceptance checks: commit, push, then paste the next block from
`MASTER_BUILD_PROMPT.md`.

**2c. Which Claude model and effort to build with.** Set both in Claude Code before pasting a phase
(the model picker, and the effort setting beside it). Chosen 5 Dec 2026; re-check the model list
when newer models appear.

| Phases | Model | Effort | Why |
|---|---|---|---|
| Rest of 1, then 8 and 9 | Sonnet 5.5 | `medium` | Downloads, reports and deploy are routine work |
| 2, 3, 4, 4R | Fable 5.2 if the account has it | `high` | The scene bake and the rendering engine are the hard part |
| 2, 3, 4, 4R (no Fable) | Opus 5.5 | `xhigh` | Same phases on the next strongest model |
| 5, 6, 7 | Opus 5.5 | `high` | Simulator, agents and workspace: careful work, well specified |

- One model for everything: Opus 5.5 at `high`. Its own default is `medium`, so set the effort yourself.
- Do not use `max` on any model: far more time and usage for little gain on this kind of work.
- On Fable, stay at `high`. Raise it only for one task that is going badly.
- Opus and Fable have the same features. Fable is stronger on the hardest, longest tasks, so on Opus
  expect more correction rounds in Phases 2 to 4, keep to one phase per session, and check the
  acceptance output and screenshots yourself. This is the expected direction, not a measured result
  for this project. Fable uses up usage limits about twice as fast.

The models the *app* calls are a separate setting, needed only from Phase 6 and only with
`DEMO_MODE=live`. In `.env`: `LLM_MODEL=claude-opus-5-5`, `LLM_MODEL_FAST=claude-haiku-5-5`.
Done in Phase 6: `temperature` is gone from `config/agents.yaml` and the agents use structured
outputs (`output_config.format`), not forced tool calls. To record answers for the offline demo:
`DEMO_MODE=live RECORD_AGENTS=1` with a key (`ant auth login` or `ANTHROPIC_API_KEY`).

## 3. Order of phases
0 → 1 → 2 → 3 → 4 → **4R** → 5 → 6 → 7 → 8 → 9.
- Stop after **4R** if only the realistic 3D city is wanted.
- If time is short for a demo: 0–4, then one EventFlow scenario through 5 and 7 with code policies
  (no live model), then 4R, then 6.

## 4. What you need on the machine
- Node 22+, Python 3.11+, git, about 15 GB free disk.
- Internet for Phase 1 only. No account or key: building heights come from a public bucket
  (`docs/14` #29), so no Earth Engine project is needed.
- Optional: an Anthropic API key for live agents (Phase 6). The default offline mode needs none.
- Optional: Blender with an MCP server for hero landmark models (Phase 4).

## 5. Working agreements
- One phase per session where possible. End each session by updating `STATUS.md` (table + session
  log) and appending decisions to `docs/14_DECISIONS.md`.
- Never mark a phase done unless its acceptance checks passed. If a check was skipped, say so in
  `STATUS.md`.
- Numbers in any document come from `manifest.json` or `eval/results/`. Nothing is typed by hand.
- When a fact about Jaipur is needed and not in `config/` with a source, stop and find the source.
- Keep the clean-room rule: do not open the Mumbai 3D site's source or data files.

## 6. Git and publishing
- Remote: `https://github.com/krish2105/jaipur-twin` (public), `origin`, branch `main`.
- **No AI attribution in history.** `.claude/settings.json` sets `attribution.commit` and
  `attribution.pr` to empty strings and `attribution.sessionUrl` to `false` for Claude Code, so no
  co-author trailer, no "Generated with" line and no session link is added. In any other tool, write
  commit messages yourself or review them before committing.
- Check before every push: `git log -5 --format='%an <%ae>%n%B'` should show only the owner and no
  trailer lines.
- `data/raw/`, `.env` and anything over 25 MiB never go into the repo (`.gitignore` covers the first two).
- Licence: MIT (`LICENSE`), for this project's code and documents. Third-party data keeps its own
  licence (`docs/12`, `data/raw/MANIFEST.md`), and the unlicensed GTFS feeds are never redistributed.

## 7. Using a different Claude account or another assistant
- **Claude Code:** clone the repo and start as in section 2. `CLAUDE.md` loads automatically and the
  project skill in `.claude/skills/` is available in the repo.
- **Claude chat (no repo access):** upload `CONTEXT.md`, `STATUS.md`, `HANDOFF.md` and the specific
  `docs/` file for the task. That is enough context for design questions and reviews.
- **The realism skill on a Claude account:** the skill file is in the repo. To add it to an account's
  own skills, use the skill review card offered in the chat where it was created, or upload
  `.claude/skills/city-twin-realism/` as a skill if the account allows that.
- Nothing in this project depends on one account's memory. If something is only in a chat, it is not
  part of the project: write it into `docs/` or `STATUS.md`.

## 8. Things that will bite
| Trap | What to do |
|---|---|
| 16-bit PNG elevation decodes wrong in browsers | Two-channel packing, `docs/04` section 5 |
| The terrain data is a surface model | Median-smooth flat areas, base = minimum under footprint |
| A landmark seed does not snap | Fix the name list or the seed; never skip a `must` landmark |
| Place categories in config do not match the data | List the real values in the extract first (`docs/16` 3.2) |
| The ward layer is the wrong delimitation | Verify and label with its year |
| Someone asks for "ultra-realistic everywhere" | Explain the realism ladder (`docs/16` section 0); promise L2, offer L3 at hero spots |
| Someone wants to pitch "a digital twin of Jaipur" to the state | Read `docs/17` section 1 first: the state already has one |
| An agent's text contains a number | It must match a simulator output or it is replaced (verifier) |
| Rain looks like snow | Halve streak count and opacity |

## 9. Contacts and accounts
Owner: Krishna Mathur (`krish2105`). Add teammates, reviewers and the Hindi reviewer here as they join.
