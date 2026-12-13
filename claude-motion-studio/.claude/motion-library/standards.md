# Motion studio standards (original defaults)
## Principles
Purpose > spectacle. Keep interface semantics, input latency and navigation independent of visual animation. Preserve identity and spatial continuity; use direction to explain relationships. Favor a single focal action. Default to quiet, not inert. User preferences outrank brand flourish. Avoid copying proprietary visual assets or unverified claims.
## Starting tokens (tune with evidence)
| Intent | Duration | Easing |
|---|---:|---|
| Immediate feedback | 80–140ms | ease-out |
| Small state changes | 140–220ms | ease-out |
| Overlay enter | 180–280ms | decelerate |
| Overlay exit | 120–200ms | accelerate |
| Layout continuity | 200–350ms | ease-in-out or spring |
| Expressive marketing beat | 350–750ms | art-directed |
| Group stagger | 25–55ms per item | cap total tail at ~200ms |
These are starting points, not standards or guarantees. Never delay interaction to fit a token. Use distance-aware timing; use springs for interruption/physical continuity when appropriate. Reduced motion: remove spatial/ambient motion; preserve immediate state cues and accessible status.
## Release gate
P0: no blocked flows, flashing hazards or inaccessible essential content. P1: no persistent focus regressions, missing reduced-motion alternatives, measurable recurring jank or lifecycle leaks. P2/P3: prioritized polish. Browser targets: 390/768/1440 widths, keyboard, touch, rapid toggles, back/forward, slow network, reduced-motion changes, remounts. No hidden content after media failure. Aim for 60Hz frame budget ~16.7ms on target hardware; measure actual performance. Suggested project targets LCP <=2.5s, INP <=200ms, CLS <=0.1 at 75th percentile field data (lab measurements do not certify field targets).
## Review scorecard
Score each 0–2: purpose, hierarchy, timing, interruptibility, accessibility, responsive behavior, performance, maintainability. 0 = fails, 1 = partial, 2 = evidence-backed pass, NR = not run. Do not total if any NR; never ship a P0/P1 merely because a score is high. Record evidence and severity per issue.
