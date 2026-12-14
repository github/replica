# ADR 0005: Agent processes live in `processes/`

Status: accepted on December 14, 2026.

## Context

Agents follow written processes, such as deciding when a change is ready for human review. Without a fixed place for them, these processes end up mixed into general guides, ADRs, or agent instructions. Agents and contributors then cannot tell which text is the live process, and copies drift apart.

## Decision

Any file-based process that AI agents must follow lives in the root `processes/` folder, one process per file.

- The process file is the single source of truth for that process.
- An ADR may explain why a process exists or changed, but it is not the live process.
- Agent instructions, such as `AGENTS.md`, and relevant guides link to active processes instead of repeating their steps.
- A draft process says it is a draft at the top. Agent instructions do not link to it until it is active.

This is a placement rule for new and changed processes. It does not move existing guides, skills, or general conventions.

## Consequences

- Agents and contributors find every agent process in one place.
- Changing a process means editing one file, not several copies.
- Agent instructions must link to a process for agents to follow it, so adding a file alone does not activate it.
- Contributors need to judge whether new text is a process or general guidance. Conventions and how-to guides stay in `docs/` or the affected project.

## Alternatives

- **Keep processes in `docs/` guides:** Rejected. Processes blend into general guidance, and agents cannot tell which steps are mandatory.
- **Write processes into `AGENTS.md`:** Rejected. It grows the always-loaded instructions and duplicates text that guides also need.
- **Use skills for every process:** Rejected for now. Skills are loaded on demand by matching a description, so they do not guarantee an agent follows a required process.
