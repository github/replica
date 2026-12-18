# Using this skill here

- The skill's links are relative to `.github/skills/code-review/` in the repository. For example, `../../../AGENTS.md` is the root `AGENTS.md`, and `../../extensions/replica-prototype/README.md` is `.github/extensions/replica-prototype/README.md`.
- You can't see the pull request's description, comments or check output. The custom instructions in your system prompt come from main. The repository has the change applied, but its guides keep main's text, so the diff is the only place to see the change's edits to them; assess those edits as content. Name the checks you couldn't run in `overall_explanation`, not as findings.
- Report each problem as a finding in the JSON format the request describes.
