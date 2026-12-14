# Source note (v2.3 cut, 14 December 2026)

Replica is the open-source project from GitHub Design. The film shows it with the Agents and Humans
enhancements (copilot-poc). Agents and Humans made the film; it is not a GitHub production.

## Verified in the product (v1 captures, 12-13 December 2026, `~/copilot-poc` at a0cfc86, running locally)
| In the film | What happened |
| --- | --- |
| Pactora build (v0; the v2.3 frames below replay its plan) | A real build request: the screen came back from Copilot (`/screen` in `src/index.ts`) in 20.1 s, and the wait is cut. The app calls the run a sample build ("the preview and diff are made up so you can see the flow"), and the film labels it "Sample build". The film shows no build time. |
| Share and walkthrough link (s0, s3, m-before) | A real view-only link and the real page it opens. |
| Pick & polish revision (v1: f1, f3, tab-before, tab-after) | A real revision request. Comparing the screen data before and after, the only value that changed is the tab count, 7 to 3. The app shows the step as 6.4 s; the wall-clock time was 8.7 s. The film claims no time. |
| "Continue in Copilot app" (base-submitted) | The base project's own dialog, shown in the Replica Hub Storybook (upstream commit 67b1583). |

## New in v2.3: the brief, Copilot's lens check and its grounding questions, recorded from the app
Recorded on 14 December 2026 the same way as v2.2: the copilot-poc frontend (`public/`) served locally, real mouse
clicks and key presses, the API answered in the browser by the v1 data (no sign-in, no token, no request left the machine).
The beat stays at full-window size from the template to the built prototype.
- **Template and brief** (`c-gallery`, `c-gallery-hover`, `c-template`, `c-type.mp4`, `c-typed`): she opens the Issue
  tracker template and types the brief with the keyboard (a frame every six characters, played back at typing speed).
- **Copilot's steps** (`c-sent`, `c-steps`, `c-plan-typing`): the app's own steps after the brief is sent: Apply team
  setup (16 guardrails, 2 skills), Hook: Load team decisions, Read your memories (none saved yet) and **Check the brief ·
  Product**. The team setup and hook are the product defaults (`DEFAULT_CUSTOM` in `src/index.ts`). Only the Product lens
  is on, as in the v1 run. The mock held its answer for 4.2 s so the check could be photographed while running; the
  2.4 s it then shows is the mock's figure.
- **Grounding questions** (`c-plan`, `c-scrollup.mp4`, `c-plan-q`): the plan and the three questions with the answer
  Copilot marked "Recommended" are the ones Copilot returned in the v1 run with the Product lens (two answer options of the
  third question were added in v2.1, see below). The thread was scrolled up by script to the first question (a real scroll
  of the app's thread). Labelled "Replayed from a real run".
- **Her answers** (`c-pick1`, `c-scrolldown.mp4`, `c-pick1-bottom`, `c-pick2`, `c-reply`): she picks one answer per
  question; the third pick sends them, as the app does. Copilot's reply is the v1 reply.
- **Build** (`c-building`, `c-built`): Build it, the "Design the first screen" step, and the built preview. The mock
  answered after 15 s, so the built screen shows "15 s"; the other step times (branch, edits, tests, hook) are the
  app's sample-build steps. The film claims no time. Labelled "Sample build".

## New in v2.2: Pick & polish, the comments panel and Changes, recorded from the app
Recorded on 14 December 2026 from the copilot-poc frontend (`public/`) served locally, driven with real mouse clicks and
key presses, with the API answered in the browser by the v1 data (no sign-in, no token, no request left the machine).
- **Pick & polish to resolved** (k0-k2, `h-type.mp4`, `h-typed`, `h-comments`, `h-fixing`, `h-fixedlist`, `h-thread`,
  `h-resolved`): she turns Pick & polish on, picks the Follow-ups tab, types the note and chooses **Save**, so the note
  goes to the comments panel. **Fix all** sends it to Copilot, the note moves to In progress and then Ready to review,
  and she marks it resolved, which Create PR waits for (`refreshBuild()` in `app.js`). The revised screen is the v1
  revision (tab count 7 to 3), returned by the browser mock 3 s after the request; the film claims no time. Copilot's
  note reply is the app's fixed text in `polish.js`. Note times read 3:00 PM because the browser clock was set to the
  sample build's own time. The pick label reads "Follow-ups7 nav item", as the app writes it.
- **Tested** (`h-tested`): the revised prototype with the conversation hidden, at 80% browser zoom so the whole page
  fits. The note's pin floats beside the heading because the app stores its position against the narrower preview.
- **Changes** (`h-changes`, `h-changes-hover`): the Changes tab and Create PR. The app badges this diff "sample diff",
  and the film labels it "Sample diff". The Pick & polish fix does not add a revision to the list.
- The drawn "Walkthrough note" card is gone: feedback in the film now comes only through Pick & polish and its comments
  panel. The coral outlines on the tab and the Overdue card are drawn highlights.

## Sharpened in v2.1: the product screens re-rendered at 3x
The v1 captures were 1280 × 720. For this cut, 15 of them (v0, b1, b2, p1, t0, t1, f1, f3, k0-k3, s0, s3 at 3840 × 2160;
m-before at 2256 × 1269) were rendered again from the same copilot-poc frontend (`public/`) in a local browser, with
the API answered in the browser by the data transcribed from the v1 captures (no sign-in, no token, no request left the
machine). Each re-render was compared with its v1 capture in 80 px tiles: the app and Pactora screens match within
2 px; the template previews (t1, p1, b1, b2) match within 1-2 px, with a few tiles 2-3 px off where the letter shapes differ.
Differences:
- Text is set in Inter, not the SF Pro of the Mac captures, and monospace in Liberation Mono, not SF Mono.
- Sample data never seen in the v1 captures was added to fill the page: donor rows 5-7 (Graham Ellery, Owen Hale, Priya
  Desai; only the top edge of row 5 shows, in v0) and two answer options for the third question. Every name the
  captures show is kept.
- The green pixel pattern on t0 and t1 is random in the app, so it differs from the captures.
- The times on screen (1 s, 6.4 s) are the ones the v1 captures show. The 1× originals are kept outside the project.

## New in v2: real UI with sample answers
- **Create, lenses, memories, memory graph, skills, hooks, guardrails** (`assets/ui/n-*.png`): the real copilot-poc
  frontend (`public/`) served locally, with the API answered by sample data in the browser (no sign-in, no token).
  The lens text and Customize defaults are the product's own defaults (`DEFAULT_LENSES`, `DEFAULT_CUSTOM` in
  `src/index.ts`). The repository `github/prototype`, the login "network101" and the nine Pactora memories are
  sample answers. Labelled "Sample data".
- **Build brief in the composer** (`assets/ui/base-brief.png`): the upstream Replica Hub Storybook story
  `hub-pages-repositories-create--single` with a build brief typed in.

## Drawn for the film, labelled on screen
- **The note's words** ("Show the overdue count in this tab, not every follow-up.") were written for this film and
  typed into the real Pick & polish box. No teammate sent them.
- **What Create PR adds:** a card drawn from what Create PR writes (`prContent()` in `src/index.ts`: README with the
  brief, Copilot's plan and a view-only prototype link; `screen.json`; `PRD.md`; the body line "Review it here;
  merging is up to the repository's maintainers"). No pull request was opened, and the film never shows one opened.
  Labelled "Not run in this demo".
- **Sample build / Sample data:** the donors are made up; the branch name and "+21 -3" change count are simulated.
- Cursor, outlines, highlights, crops, lower-thirds, the title card and the Replica end card were added in the edit.
- Behind each photo card (her portrait, the team photo, the closing portrait) the app is softened with a blur so the
  photo reads first.
- The lockup "Replica × Agents and Humans" on the title and end cards is the film's own. It is not a GitHub mark of
  partnership: GitHub Design open-sourced Replica, and Agents and Humans built the enhancements shown.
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
- Voice: ElevenLabs stock voice "Juan", eleven_v4; pauses trimmed, read sped up 6%, -16 LUFS. The Pactora paragraph
  ("She starts with her team's template ... builds a working prototype.") and the closing line ("Your team's expertise,
  orchestrated by Copilot.") are later takes of the same voice, cut in at pauses, matched to the main take's loudness
  and peak.
- Music: "Orbis" by BerryDeep (album *Orbital Code*), supplied by the user; the file is tagged "Licensed for video by
  Artlist.io". **Confirm the licence covers this use.** Edited to the cut: the opening four-bar phrase plays twice
  (the first time under the title card), the quiet section before the second drop plays six bars longer (its own bars
  21-27 repeated, joined on the beat) and six bars are cut from the last section, so the drops land on "Now, Agents and
  Humans" (0:22.2) and on Pick & polish (1:16.7), and the last section plays out after the final line.
- **Voice tag removed from the music.** The supplied file carries a spoken watermark (a woman's voice) four times, at
  0:10.4, 0:30.6, 1:00.5 and 1:20.7 of the original. A speech detector (Silero VAD 6) found all four; each was replaced
  by the same bars from a clean repeat of the phrase (2 or 4 bars away), on the beat, with 20 ms equal-power joins.
  Afterwards the detector finds no speech in the music (highest score 0.32, against 0.5 for speech; the narration scores
  over 0.9), and spectrograms of the four spots show no voice.
- Mix: the music sits about 16 dB under the voice wherever the voice speaks (voice -17.5 LUFS, music -33.5 LUFS), and
  plays louder only under the title card and after the last line.
- Sound effects: the HyperFrames bundled set.
