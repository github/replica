# Replica vertical clips

Twenty 9:16 highlight reels of the Replica film for TikTok, Instagram Reels, YouTube Shorts, X and LinkedIn:
one trailer, then one clip per capability in lifecycle order. The rendered clips are in
[`deliver/clips/`](deliver/clips), and the post copy for each platform is in [POSTS.md](POSTS.md).

| Clip | Stage | Shows |
| --- | --- | --- |
| 01-trailer | Lifecycle | From idea to pull request, with Copilot |
| 02-connect | Start | Copilot on your own seat: cloud agent or your own machine |
| 03-spec | Create | Create a spec; Copilot drafts it; prototype from it |
| 04-templates | Create | Your team's templates and a low-fidelity starter |
| 05-lenses | Create | Product, Engineering, Design and Content lenses |
| 06-questions | Create | Copilot plans, then asks grounding questions |
| 07-you-decide | Create | Recommended answers; nothing is sent without you |
| 08-build | Build | A working screen, on a branch, tests run |
| 09-changes | Build | The Changes tab: every revision and diff |
| 10-pick-polish | Polish | Pick an element and say what should change |
| 11-fix-all | Polish | Fix all, updated in place, resolved |
| 12-suggest-memories | Remember | Copilot suggests memories; you choose Save |
| 13-memory-graph | Remember | The memory graph and each memory's source |
| 14-learnings | Remember | Learnings from your recent requests |
| 15-guardrails | Customize | Your team's rules in every build |
| 16-skills | Customize | Commands your whole team can use |
| 17-hooks | Customize | Checks that run themselves |
| 18-share | Ship | A view-only link, or invite developers |
| 19-create-pr | Ship | What Create PR adds (not run in this demo) |
| 20-agent-access | Agents | Bring your own agent over MCP |

## Rebuild and render

```bash
python3 tools/build.py          # writes index.html, compositions/ and slots.json from tools/clips.py
npm run check                   # lint, layout and safe areas, contrast, craft
tools/render_all.sh             # every clip to deliver/clips/<id>.mp4
tools/render_all.sh 03-spec     # one clip
```

`tools/build.py` copies the music from `../replica-copilot-film/assets/audio/` (it is not committed here).
[SPEC.md](SPEC.md) gives the layout, timing and rules, and [REVIEW.md](REVIEW.md) gives what was checked.

## Screens

Every screen is a capture of the real `copilot-poc` frontend, served from disk inside Playwright with each API call
answered by sample data. No one signs in, and requests to any other host are aborted. The scripts are in
`tools/capture/`: they read `../copilot-poc/public` (or `COPILOT_PUBLIC`), write PNGs to `OUT` (default `out/`), and
import Playwright from `/opt/node-tools`; change that import to `playwright` to run them elsewhere.
