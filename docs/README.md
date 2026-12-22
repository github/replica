# Contributor documentation

These guides apply across the Replica monorepo. Start with [Contributing](../CONTRIBUTING.md) for setup and the contribution workflow.

## Prototype guides

[Create your first local prototype](local-prototyping.md) walks someone trying Replica on their own through creating a starter repository, previewing it in the canvas, adding team guidance, and building a first prototype without Hub.

[Get started with Replica](getting-started.md) walks new users through installing Copilot, adding their team's repository and canvas, creating a local prototype, and adding controls.

[Set up a prototype repository](../processes/prototype-repository-setup.md) guides agents through new or existing repository targets, starter installation, the fresh-session handoff, and a verified local preview before optional product guidance or team setup.

[Record Hub and canvas flow evidence](../processes/record-hub-flow-evidence.md) guides agents through selecting, recording, reviewing, and attaching journey videos and screenshots to a pull request.

[Set up and configure your prototype environment](prototype-environment.md) walks maintainers through creating the shared repository, adding design-system guidance and starting pages, and inviting the team. This local team baseline does not require Hub.

## Shared conventions

- [Coding conventions](coding-conventions.md): small, complete changes and behavior-focused tests.
- [Documentation conventions](documentation-conventions.md): plain language, product discussions, and useful diagrams.
- [Testing and review](testing-and-review.md): choosing checks, reviewing changes, and dependency updates.

Commits and pull requests follow the [contribution conventions](../CONTRIBUTING.md#commits-and-pull-requests). Agents start with the [root instructions](../AGENTS.md), then read the instructions for the area they are changing.

## Project guidance

- [Hub documentation](../hub/docs/README.md) covers the TypeScript API and frontend, local development, configured deployment, and current limits.
- [Azure Hub installation](../infrastructure/README.md) covers Terraform, release ordering, ownership, and recovery.
- [Installer terminal design](../infrastructure/docs/terminal-design.md) records working TUI patterns for layout, field feedback, progress, and resumable sessions.
- [Shared deployments](../infrastructure/docs/shared-deployments.md) explains how another operator or automation updates an installation someone else created: shared inputs, deployment records, lock takeover, and required access.
- The [shared starter instructions](../starters/shared/REPLICA-AGENTS.md), [setup guide](../starters/shared/SETUP.md) and each app in the [starter catalog](../starters/catalog.tsv) cover the copyable prototype apps and skills.
- [Build action setup](../CONTRIBUTING.md#replica-build-action) covers the shared action.
- [Controls documentation](../hub/docs/prototype-controls.md) covers the shared engine and definition schema owned by Hub.
- [Prototype canvas](../hub/docs/prototype-canvas.md) covers the Copilot plugin and injected Controls integration.
- [Replica learning](../packages/learning/README.md) covers trying it on a prototype without Hub, the command, and bringing your own provider. [ADR 0001](adr/0001-learning-extension-architecture.md) explains its design.
- [Replica review](../packages/review/README.md) covers the advisory AI reviews of pull requests, how they run, their reviewers and settings, and reviewing a change locally.
- [Decision-model interfaces](decision-model.md) covers the host-neutral taskset contract and Hub's integration with compatible customer-operated runtimes.

Keep project-specific behavior and commands in those guides. The starter is copied into independent repositories, so its instructions must work without this monorepo's root documentation.
