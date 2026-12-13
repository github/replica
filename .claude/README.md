# Claude skills on this branch

Claude Code loads everything in `.claude/skills/` when a session starts in this repository, including cloud sessions. Start with `/motion-director`.

## Sources

| Skills | Source | Commit | Licence |
| --- | --- | --- | --- |
| `motion-director`, `motion-ui`, `motion-choreography`, `motion-scroll`, `motion-spatial`, `motion-vector`, `motion-engineering`, `motion-audit`, `motion-performance`, `motion-brand-site` | `claude-motion-studio/` in this repository | n/a | n/a |
| `animate` and 21 other interface skills | [emilkowalski/skills](https://github.com/emilkowalski/skills) | `8660acef2380863cd8a6f40febd208e4f396d0d2` | MIT |
| `gsap-*` | [greensock/gsap-skills](https://github.com/greensock/gsap-skills) | `aed9cfd3277740755f6bfc1155c7aa645403b760` | MIT |
| `threejs-*` | [CloudAI-X/threejs-skills](https://github.com/CloudAI-X/threejs-skills) | `0e181866f095b5f06d005133876e926515390d95` | MIT |
| `scroll-craft` | [nateherkai/scroll-craft](https://github.com/nateherkai/scroll-craft) | `75d81f74e83692add18cd7a8a8e078b8a887a579` | MIT |
| `impeccable` (Claude build) | [pbakaus/impeccable](https://github.com/pbakaus/impeccable) | `74ddba3908da19c792be3b82e041f7b563381677` | Apache-2.0 |
| `motion-design` | [LottieFiles/motion-design-skill](https://github.com/LottieFiles/motion-design-skill) | Earlier copy, commit not recorded | MIT |

Licence texts are in `third-party-licenses/`.

## Network access

- `impeccable` downloads a checksum-verified program from its GitHub releases the first time its script runs. Its automatic hooks are not enabled here.
- `scroll-craft` can generate paid media through kie.ai. It needs `KIE_AI_API_KEY` in the environment. Never commit that key.

`.claude/motion-library/` holds the shared standards, recipes and runtime helpers for the `motion-*` skills.
