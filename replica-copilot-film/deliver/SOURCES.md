# Source note (v2 cut, 13 December 2026)

Replica is the open-source project from GitHub Design. The film shows it with the Agents and Humans
enhancements (copilot-poc). Agents and Humans made the film; it is not a GitHub production.

## Verified in the product (v1 captures, 12-13 December 2026, `~/copilot-poc` at a0cfc86, running locally)
| In the film | What happened |
| --- | --- |
| Pactora build (v0, b1, b2, p1, t0, t1) | Real. Copilot designed the Pactora screen in 20.1 s; the wait is cut. "Built in 20 s" on screen comes from this run. |
| Share and walkthrough link (s0-s3, k0-k3) | A real view-only link and the real page it opens. |
| Pick & polish (f1, f3, tab-before, tab-after, typing) | A real revision in 8.7 s. Comparing the screen data before and after, the only value that changed is the tab count, 7 to 3. "9 s" on screen rounds this run. |
| "Continue in Copilot app" (base-submitted) | The base project's own dialog, shown in the Replica Hub Storybook (upstream commit 67b1583). |

## New in v2: real UI with sample answers
- **Create, lenses, memories, memory graph, skills, hooks, guardrails** (`assets/ui/n-*.png`): the real copilot-poc
  frontend (`public/`) served locally, with the API answered by sample data in the browser (no sign-in, no token).
  The lens text and Customize defaults are the product's own defaults (`DEFAULT_LENSES`, `DEFAULT_CUSTOM` in
  `src/index.ts`). The repository `github/prototype`, the login "network101" and the nine Pactora memories are
  sample answers. Labelled "Sample data".
- **Build brief in the composer** (`assets/ui/base-brief.png`): the upstream Replica Hub Storybook story
  `hub-pages-repositories-create--single` with a build brief typed in.

## Drawn for the film, labelled on screen
- **Walkthrough note:** written for this film and drawn on the real shared page. No teammate sent it.
- **What Create PR adds:** a card drawn from what Create PR writes (`prContent()` in `src/index.ts`: README with the
  brief, Copilot's plan and a view-only prototype link; `screen.json`; `PRD.md`; the body line "Review it here;
  merging is up to the repository's maintainers"). No pull request was opened, and the film never shows one opened.
  Labelled "Not run in this demo".
- **Sample build / Sample data:** the donors are made up; the branch name and "+21 -3" change count are simulated.
- Cursor, outlines, highlights, crops, lower-thirds, the title card and the Replica end card were added in the edit.
- End card address: replica.agentsandhumans.ai. In `copilot-poc/wrangler.jsonc` the bare domain routes to the Copilot
  Worker, which redirects it to /copilot/ (`src/index.ts`). Not opened from this session: the network blocks the host.

## Photos (labelled "Stock photo")
| File | Source | Status |
| --- | --- | --- |
| `assets/photos/dev-smiling.jpg`, `dev-direct.jpg`, `dev-side.jpg`, `dev-focused.jpg` | pixdeluxe / iStock (Getty Images) 2186780914, 2186780947, 2186780921, 2188069561 | **Not licensed.** 612 × 408 website previews, metadata stripped. Buy the licences and swap in the full files before the film is shared. |
| `assets/photos/team.jpg` | Supplied by the user; source not in the file (same shoot as the home page's Unsplash+ team photo) | **To confirm** source and licence. 547 × 365. |
The people shown are models, not customers, and do not endorse Replica, GitHub or Agents and Humans.

## Changed for the capture
- The share link showed a local address. Its host was changed to replica.agentsandhumans.ai.
- The app's background colour was held to green, and reduced motion was on.
- The v1 capture used the project owner's GitHub sign-in. The initials "NE" are visible.

## Sound
- Voice: ElevenLabs stock voice "Juan", eleven_v4, one take; pauses trimmed, read sped up 6%, -16 LUFS.
- Music: "Orbis" by BerryDeep (album *Orbital Code*), supplied by the user; the file is tagged "Licensed for video by
  Artlist.io". **Confirm the licence covers this use.** Edited to the cut: the opening four-bar phrase plays twice
  (the first time under the title card) and four bars are cut from the last section, so the drops land on "Now, Agents and
  Humans" (0:22.2) and on Pick & polish (1:05.8), and the last section plays out after the final line.
- Sound effects: the HyperFrames bundled set.
