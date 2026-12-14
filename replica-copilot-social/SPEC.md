# SPEC: Replica vertical clips (v1)

GOAL: twenty short vertical highlight reels cut from the Replica film's story. One trailer for the whole lifecycle, then
  one clip per capability, from connecting Copilot to bringing your own agent. Each clip makes a viewer think "Copilot does
  that step for my team, and I stay in charge", then sends them to replica.agentsandhumans.ai.
OUTPUT: HyperFrames, 1080x1920, 30 fps. All twenty clips are mounted back to back in index.html; slots.json gives each
  one's start and end, and tools/render_all.sh renders each slot to deliver/clips/<id>.mp4. The trailer runs 29.1 s
  (16 bars); the others run 23.667 s (13 bars).
SOURCE: tools/clips.py holds the plan (beats, captions, labels, shots, camera regions, cursor and highlight marks).
  tools/build.py writes index.html and compositions/clip-NN.html from it and copies the assets. Edit clips.py, then
  run `python3 tools/build.py`; never edit the generated HTML by hand.
SCREENS: every screen is a capture of the real copilot-poc frontend (1280x720 CSS at scale 3, most at 3840x2160),
  answered with sample data inside Playwright: nothing signs in and nothing leaves the machine. tools/capture/
  holds the capture scripts. The film's own captures are reused where they show the same step.
STRUCTURE: a clip is five beats of two bars each (the trailer: a two-bar hook, then eleven one-bar beats), then a
  three-bar call to action. A beat is one caption line and one to three shots. The hook caption is on screen
  from frame 0, so the first frame works as the cover.
LAYOUT (px, 1080x1920): brand line "Replica × Agents and Humans" at y 294 and a stage pill ending at x 888. The window is
  768x480 at (120, 360), radius 16, the film's shadow; the camera moves inside it only. Below it, the honesty label
  (y 862, 34 px) and the caption (y 930, 66 px / 600, at most three lines, 660 px wide). Everything that reads sits in
  the area all three apps leave clear: y 288-1248, x 120-888 above y 840 and x 120-780 below it.
LOOK: ground #f4f4f2, ink #1f2328, Mona Sans. The film's Bayer dither in two bands, above the brand line and low at
  the bottom under the apps' own captions: coral while the hook states the problem, wiping to green as the second beat
  lands. Captions arrive word by word with a short blur-in. Highlights are the film's green outline; the cursor is the
  film's arrow at 40 px on screen, and every click on screen has a soft click on the track.
CALL TO ACTION: the GitHub mark (88 px, ink, unmodified, as on the film's end card) at y 440, then "Replica ×" /
  "Agents and Humans", "Open-sourced by GitHub Design.", "Your team's expertise, orchestrated by Copilot.", then
  replica.agentsandhumans.ai in green with a rule. With the credit line, the mark attributes Replica's open-source
  release to GitHub; nothing on the card says GitHub made the clips. The credit line ends above y 840.
MUSIC: "Orbis" (BerryDeep), the film's 132 bpm re-cut. Each clip starts on a drop (file 21.788 s or 76.348 s), alternating, at
  volume 0.6 with a 1.4 s fade at the end: about -14 LUFS integrated, true peak below -1 dBTP. No voice.
LABELS: Sample data, Sample build, Sample diff, Sample draft, Replayed from a real run, Not run in this demo. A run of beats
  with the same label shows one label.
BANNED: dark void, glow, gradients, glass, tilted UI, invented screens, a PR shown opened or merged, numbers or counts in the
  edit's own text (counts the app shows stay as captured), a "free" claim.
