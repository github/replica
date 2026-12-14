# Review: Replica vertical clips (v1)

What was checked before delivery, and how. The mix was measured, not listened to.

## Checks

- **HyperFrames check** (`npm run check`, pinned 0.9.107, 120 layout samples across all twenty clips): no errors.
  - Layout: no safe-area or overlap issues for TikTok, Instagram Reels or YouTube Shorts.
  - Contrast: all 65 text checks pass WCAG AA.
  - Craft: no text under the 28 px phone floor. The stage pill and the Create PR card were raised to 28 px after the
    first pass flagged them at 22 px.
  - Lint: only `timeline_track_too_dense` notes, which ask for smaller sub-compositions. Each clip is already its
    own composition.
- **Storyboards.** Before the build, every shot's first and last camera region was cropped from the captures and
  read. Six framings were changed: text was cut off, or the frame was mostly the dimmed app behind a dialog.
- **Snapshots.** Every clip was snapshotted at its hook frame and in each beat, and the frames were read. Seven more
  framings were tightened: Connect's ready dialog and local agent, the trailer's and the spec clip's first frame,
  the typed brief, the memories graph, the memory-graph hook, and the accepted learning, which now ends on the
  "Accepted and saved to memories" toast.
- **Rendered files.** A first test render showed that words animated with a stagger appeared at full opacity
  before their fade began, which made the end card arrive all at once. Captions and end-card words now start
  hidden in CSS. Frames from the re-render show captions blurring in word by word and the end card building
  line by line.
- **First frames.** The first full render's cover sheet showed four clips (06, 12, 15 and 18) opening on one wrong
  frame: the end card of the clip before, or an empty window. Their start times had been rounded up to 4 decimals
  (265.7667 for frame 7973, 265.766666… s). The renderer draws a clip's first frame at exactly frame / 30 s, which is
  just before that written start. `tools/build.py` now counts whole frames and writes each start rounded down, so
  every clip is on from its first frame. The six clips whose start moved (03, 06, 09, 12, 15, 18) were rendered
  again, and `tools/verify.py` now compares frames 0 and 1 of every clip.
- **Music offset.** The rendered audio of clips 03 (first drop) and 02 (second drop) was cross-correlated against
  `orbis-cut.flac`. Each starts at its drop, 21.788 s and 76.348 s, to within 0.25 ms.

## Every clip

Measured on the delivered files with `python3 tools/verify.py`. The pass bar: 1080x1920, the planned frame count,
an audio track, a first frame that matches the second (mean grey difference under 1), −16 to −13 LUFS integrated,
and a true peak at or below −1 dBTP.

MEASUREMENTS

Contact sheets are in `deliver/sheets/`. `covers.jpg` shows every clip's first frame, and each `strip-<id>.jpg`
shows one frame from each beat and the last frame.

## Honesty

- Every screen carries its label: Sample data, Sample build, Sample diff, Sample draft, "Replayed from a real run",
  or "Not run in this demo" on the Create PR card.
- No pull request is shown opened or merged. Clip 19 shows what Create PR adds and says that merging is up to the
  maintainers.
- No numbers or counts appear in the edit's own text. Counts the app shows (Follow-ups 3, requests analyzed)
  stay as captured.
- The end card credits Replica as "Open-sourced by GitHub Design." and uses no GitHub mark.
- Agent tokens on the Agent access screens are sample names and dates with no token values. The `REPLICA_TOKEN`
  shown is the app's own placeholder.

## Known limits

- **Window size.** The screens sit in a 768 px window inside the safe area, so small UI text is legible but not
  large. The captions carry each beat for viewers on small phones.
- **Music.** The music is a Pixabay track. If an app's music matching flags it, POSTS.md says how to swap in a
  library track.
- **Not watched in the apps.** No clip was uploaded to a platform to check against its live UI. The safe areas
  come from the HyperFrames check's platform zones.
