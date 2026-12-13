# Engine decision table
| Need | First choice | Escalation |
|---|---|---|
| Hover/focus/press | CSS | existing motion runtime for interruptible gesture |
| Enter/exit/layout continuity | Existing runtime or CSS | Motion if approved |
| Timeline/scroll sync | CSS sticky/native scroll | GSAP + ScrollTrigger |
| Vector motion | CSS/SVG | approved Lottie or GSAP plugin |
| Spatial visualization | SVG/canvas | Three.js or existing R3F |
| Status/loading | accessible HTML/CSS | none unless justified |
Pick one owner of each animated property. Do not install every library. Check installed versions, licensing and package provenance separately from skill licenses. For server-rendered apps prefer stable static HTML and small client islands. Favor CSS and progressive enhancement. Review dependency diff before installation.
