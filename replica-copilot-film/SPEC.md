# SPEC: Replica with GitHub Copilot

GOAL: a developer finishes thinking "I'd stay in one window, and the calls stay mine".
OUTPUT: HyperFrames, 1920x1080, 30 fps. TIME: 88.4 s = 2652 frames. The voice is the clock (starts at 0.4 s).
LOOK: ground #f4f4f2 (the product's sign-in page). Ink #1f2328. Mona Sans (the product's own face): captions 38 px / 500,
  labels 28 px / 500, end line 100 px / 500 at -2%. Medium: Replica's 8x8 Bayer dither field, 12 px cells, on the right edge.
  Coral #d1344c/#ff7a8a = an open question. Green #258b48/#47b966 = answered. It changes 4 times, only when the story does.
WINDOW: one 1568x882 window at (176, 36), radius 16, 1 px #d1d9e0, shadow 0 24px 60px 14%. It never moves once Copilot is inside.
  Screens are real captures at 3x; read-me text lands at 28 px or more. The camera moves inside the window only.
MOTION: camera power3.inOut 0.7-1.1 s; cursor power3.inOut 0.5-0.7 s, then a still beat, then the click and its result on the same
  frame; window exit power3.in 0.45 s; popovers power4.out 0.35 s. Landed things stay still.
SHOTS (s): 0 question typed | 3.6 the table she has in mind | 8.1 the brief | 11.2 base Create page | 15.9 "Continue in Copilot app",
  window leaves | 19.1 one window, outline walks brief/plan/preview/notes | 26.2 cloud or local, with the local connector really
  connected | 38.2 template, notes, question, "Show overdue first" | 50.8 Build it, the screen, overdue rows | 58.4 share, teammate's
  view, note | 68.4 Pick & polish, 7 becomes 3 | 75.4 same frame replayed | 81.5 end card.
LABELS: lower left, at the point of use: Open-source base, Sample data, Sample build, Verified local run, Demo feedback.
BANNED: dark void, glow, gradients, glass, three cards, floating tilted UI, drifting titles, docked logo, invented screens, PR/merge/test
  claims, "seamless", "effortless", time claims.
QA: 1.5 question readable; 17 hand-off; 24 outline; 32 local; 49 choice selected; 56 overdue rows; 64 note on tab; 74.9 tab says 3; last frame URL.
