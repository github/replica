# Claude Motion Studio
A project-local (or personal) motion design toolkit for Claude Code: ten original composite skills, a shared reference and runtime library, and a quarantined upstream repository downloader.

## Quick start (macOS/Linux)
Requires Python 3.9+; Git and internet access only for optional upstream fetching. From the extracted folder:

```sh
python3 studio.py install --project /path/to/your/project
python3 studio.py verify --project /path/to/your/project
python3 studio.py fetch --project /path/to/your/project
```

The first two commands work offline. The third retrieves all seven upstream repos at their current default-branch commit, records commit IDs, paths to candidate skills and license files, and stops with a nonzero status if any repository fails. It never activates upstream code or executes repository scripts. It refuses symlinks/submodules, so an affected repository needs manual review. Original upstream content is **not bundled**: archive downloads were blocked during creation. Commit IDs are resolved locally on fetch, not pre-approved or pinned by this package. Review each checkout before use; do not treat a recorded hash as a trust guarantee. Existing checkouts are not updated automatically.

For all projects, replace `--project /path/to/your/project` with `--personal`. The installer refuses existing destination folders and never overwrites an existing skill or library. To install a new release, back up and reconcile existing files manually. Do not commit large upstream clones or nested `.git` directories to your application repo; exclude `.claude/motion-library/upstream/` in your own ignore file. Keep source-lock.json if needed for provenance.

Start Claude Code in the target project and invoke `/motion-director` or a specialist directly. No runtime package is installed automatically. Copy CSS/JS/tokens selectively from the runtime library into your application when appropriate. The library paths in SKILL.md assume this project or personal layout.

## Ten super-skills
| Command | Purpose |
|---|---|
| `/motion-director` | Motion brief and orchestration |
| `/motion-ui` | Interface interactions and feedback |
| `/motion-choreography` | Timing, sequence and brand motion |
| `/motion-scroll` | Cinematic scrolling and narrative |
| `/motion-spatial` | 3D, GPU, shaders and spatial effects |
| `/motion-vector` | SVG and Lottie design |
| `/motion-engineering` | React, Next.js, GSAP and lifecycle |
| `/motion-audit` | Evidence-based critique and improvements |
| `/motion-performance` | Performance, accessibility and fallbacks |
| `/motion-brand-site` | Premium website art direction |

## Example prompts
- `/motion-brand-site Redesign our compute platform landing page using one signature motion interaction. Preserve content and routes. Build a static fallback and test responsive states.`
- `/motion-ui Improve this command palette's opening, keyboard navigation and selection feedback. Respect reduced motion.`
- `/motion-audit Review all existing animations. Produce a prioritized report, no edits.`
- `/motion-scroll Implement a static-first compute lifecycle story with three beats and an accessible narrow-screen alternative.`

## Upstream library and governance
Seven selected sources are listed in `upstream-sources.json`. Each custom skill identifies relevant source IDs; their public documentation informed the scope. The instructions and runtime starters in this package are original, not verbatim merged third-party files. After fetching, inspect `source-lock.json`, each repository's license and notice, and the relevant SKILL.md and all linked files. Review external scripts, tool calls, network endpoints and package manifests before allowing use. For optional official upstream activation, follow each repo's documented installation method only after approval, or copy reviewed self-contained skill folders into `.claude/skills` without conflicts. Some repositories need build tooling or plugins; do not assume a raw SKILL.md is sufficient. Keep vendor licenses intact. Runtime licenses and asset rights are independent. No license compatibility or security certification is implied.

## Validation
Run `python3 tests/test_studio.py` and `node --test tests/runtime.test.mjs` from the extracted folder. Tests cover install/verify/collision handling, skill frontmatter and runtime helper behavior, not Claude invocation, live GitHub fetch, browser rendering, or performance of an application. See `TEST-RESULTS.md`.
