# Review (v2.3)
- Creative calls:
  - The developer is the hero. Her portrait opens the story, then condenses into a byline avatar that changes expression on the story beats and opens back into the closing portrait on "she's driven every decision".
  - Every stage has an ink lower-third saying what she does with Copilot and what it gets her. No timings: the app calls this run a sample build, and the revision time it shows (6.4 s) is not the wall-clock time I measured (8.7 s), so the lower-thirds claim neither.
  - The music's two drops are placed on the Agents and Humans section and on Pick & polish.
- Measured:
  - `check` (0 errors).
  - Contact sheets at every photo moment and chip stage.
  - The customization cuts against the beat grid.
  - Loudness of cut E (-14.8 LUFS integrated, LRA 3.3, true peak -1.4 dBFS); no speech in the music-only title and tail (speech detector).
  - The music joins by waveform correlation (0.51 at the repeat, 0.92 at the end cut); no level step or click at either.
  - Caption times against the recording.
- Not checked: nobody has listened to the mix. The music bed was set by measurement, about 16 dB under the voice.
- Cut D: the walkthrough is recorded from the app (Pick & polish, Save, comments panel, Fix all, resolved), the tested shot is the
  whole revised prototype zoomed out, the PR beat opens on the Changes diff, the push-ins run 1.3-1.6 s instead of 0.9-1.1 s,
  and the music's spoken watermark is removed.
- Cut E:
  - The Copilot-in-canvas beat is recorded from the app and plays wide: her team's template, the brief, Copilot's steps,
    "Check the brief" through the Product lens, its grounding questions, her answers, the build. The voice says why it asks:
    so the prototype stays consistent with the team's practices. The run is replayed in the real frontend from the v1 data, labelled "Replayed from a real run".
  - Fewer push-ins: Pactora and the walkthrough open wide; the camera moves in only after the full experience has been seen.
  - The app behind a photo of the developer or the team blurs a little, so the photo leads.
  - The close is shorter: "Your team's expertise, orchestrated by Copilot." on screen and in the voice.
  - The voice has two later takes spliced in (the Pactora lines and the closing line), gain-matched to the takes around them.
  - The music is six bars longer in the quiet section and six bars shorter in the last section. The film is 7.3 s longer (1:53).
- Weak spots:
  - Nobody has listened to the two voice splices; the take, room and pace may not match exactly.
  - The stage chip covers the app's own lens chip during "Check the brief", so the lens is named by the chip and the voice, not the app.
  - The replayed run checks the brief through the Product lens only, while the harness beat shows four lenses.
  - The person in front in the team photo is not the developer, so viewers may read them as "she".
  - In dev-direct she wears a different top from the other three photos.
  - The closing portrait is at full size for only ~0.6 s.
  - The photos are 612 px previews, and they go soft at this size.
  - The PR moment is a drawn card, not a capture of Create PR.
  - The resolve step is quick (about 1 s), and the tested shot's text is small because the whole page is shown.
  - The 15 product screens are 3× re-renders of the v1 captures (see SOURCES.md), not the captures themselves. Text is set in Inter, as on Linux, not SF Pro.
  - The title card still reads "From creative idea to pull request." The line was taken off the end card only.
  - "Replica × Agents and Humans" next to the GitHub mark may read as a GitHub partnership.
- Kept warnings:
  - Track density: captions, labels and screen states are separate clips so they stay editable.
  - One clip start is scene-local on purpose.
  - `duplicate_media_discovery_risk` in hero.html: the card and the avatar share photo files.

