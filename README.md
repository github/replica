<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/README_GitHub-Replica_Banner_Dark.svg">
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/README_GitHub-Replica_Banner_Light.svg">
    <img src=".github/assets/README_GitHub-Replica_Banner_Light.svg" alt="GitHub Replica: Prototype, learn and train your design harness." width="1200">
  </picture>
</p>

# Replica: An open-source prototyping tool

> [!NOTE]
> `main` is now the TypeScript Hub. The Rails Hub is retired and preserved at the [`rails-final`](https://github.com/github/replica/tree/rails-final) tag. Existing clones only need `git pull`. See [branch migration](docs/branch-migration.md).

Replica helps your entire product team prototype with your design system. It's an open-source tool that uses AI to turn ideas into interactive prototypes, guided by your components, patterns, and documentation.

Designers create and approve the guidance. People across design, product, and engineering can then describe a change in the GitHub Copilot app, try the result, and refine it with their team and users.

Use prototypes to test assumptions and work through questions together. Your team still decides what should ship and how to build it.

Replica is MIT-licensed. You can prototype locally without a server. Hub adds an optional shared service for sign-in, saved Builds, previews, reviews, and deployment.

## Try Replica

Explore Replica before setting anything up.

[<img width="480" height="360" alt="Watch the Replica introduction on YouTube" src=".github/assets/replica-introduction-thumbnail.jpg" />](https://www.youtube.com/watch?v=J2Z28CwIfsA)

Catch up with the December 2026 [live webinar recording](https://www.youtube.com/watch?v=x8mSJjbfLeo)

## Get started with Replica

Replica has five parts:

| Part | What it does |
| --- | --- |
| **Starter** | Creates a local prototype project with agent skills and a working app you can adapt. |
| **Copilot canvas extension** | Opens your local prototype alongside your Copilot conversation. |
| **Replica Hub** | Stores repository, Build, preview, and review data behind an Express API and routed React frontend. Run it locally for development or use the configured deployment path described in [Hub deployment](hub/docs/deployment.md). |
| **GitHub build action** | Builds prototype files and screenshots for a connected Hub to import from GitHub Actions. It is not needed for local prototyping. |
| **Replica learning (preview)** | Turns the feedback you give agents into guidance you approve, so later prototypes follow it. It works locally without Hub and is not published to npm yet. |

**Not sure where to start?** Run `npm start` from the repository root. A local page offers each path below and sends step-by-step instructions to your agent.

**Trying Replica on your own?** Follow [Create your first local prototype](docs/local-prototyping.md) to create a repository from the starter, preview it in the canvas, and build with your team's guidance. No Hub or GitHub repository is required.

**Joining your team's prototypes?** Follow [Get started with Replica](docs/getting-started.md) to install the GitHub Copilot app, add your team's prototyping repository, install the canvas, and create your first local prototype with controls.

**Creating a prototyping repository?** Point your agent at [prototype repository setup](processes/prototype-repository-setup.md). It covers new and existing repositories, getting the starter running locally, and continuing with product guidance or a shared team baseline. Local prototyping needs no Hub.

**Want agents to learn from your feedback?** Try [Replica learning](packages/learning/README.md#try-it) on a prototype you're working on. One command connects it, and the agent then suggests learnings from your chats and Pick & polish notes. It runs locally and needs no Hub.

**Setting up Replica for your organization?** Follow [environment setup](docs/prototype-environment.md) to add shared guidance and starting pages. This local team baseline does not require Hub. Operators who want a shared service can review [Hub architecture](hub/docs/architecture.md) and the [Azure installation](infrastructure/README.md).

**How did setup go?** [Share your feedback](https://survey.alchemer.com/s3/9055055/Replica-feedback). It helps us make Replica easier to start.

### Have Copilot help you get started

Paste this prompt into the GitHub Copilot app, and Copilot will guide you:

```text
Read the Replica README at https://github.com/github/replica. Ask which getting-started path fits my needs, then guide me through it step by step.
```

### What you need

**Local prototyping** uses the GitHub Copilot app, Git, and Node.js with npm. The canvas preview runs on macOS, Linux, and Windows; Windows has [startup and policy limitations](.github/extensions/replica-prototype/README.md#start-a-dev-server). Each guide lists its exact requirements.

**A shared Hub** also needs an operator to run its container image with PostgreSQL, artifact storage, a sign-in provider, and a GitHub App. See [Hub deployment](hub/docs/deployment.md).

### Copilot requirements

- **App and sign-in:** the documented canvas workflow uses the GitHub Copilot app and requires GitHub sign-in.
- **Model access:** use GitHub-hosted models with a Copilot plan, or [connect your own model provider](https://docs.github.com/en/copilot/how-tos/github-copilot-app/use-byok-models) without a Copilot plan.
- **Your own provider:** this option is in public preview and subject to change. The provider's costs and terms apply.
- **Local preview:** the starter and canvas work without a Hub connection.

## Data and privacy

Keep credentials and real customer data out of prototype repositories. GitHub services and your selected AI provider have their own data handling and terms.

Replica learning keeps the chats it learns from in `.replica/learning/` inside your prototype checkout. It saves them only after you agree, and only while Git ignores that folder.

Hub stores users, repository access, prototype metadata, imported Build artifacts, reviews, and activity when an operator configures its database, authentication, and artifact storage. Local development can use a fixed local identity and filesystem storage; a hosted installation can use GitHub or Microsoft Entra sign-in and managed storage. Public sharing and integration with a customer-operated decision runtime are separate opt-ins. See [Hub status](hub/README.md), [deployment](hub/docs/deployment.md), and [decision-model control plane](hub/docs/decision-model-control-plane.md).

Hub remains under active development. The Azure path is a reference installation for a named non-production environment, not a managed Replica service or a production-readiness guarantee. Operators remain responsible for credentials, networking, backups, domains, and release operations.

## Support and contributions

Replica is under active development and maintained by GitHub staff. See [Support](SUPPORT.md) for help and questions, or [report a bug](https://github.com/github/replica/issues). Support is limited to the resources described in the support policy.

Tried Replica? [Share your experience](https://survey.alchemer.com/s3/9055055/Replica-feedback).

Contributions are welcome. Read [Contributing](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md) before participating.

**Report security vulnerabilities privately**, not through public issues or discussions. Follow the [security reporting instructions](SECURITY.md).

## License

This project is licensed under the MIT open source license. See [LICENSE](LICENSE) for the full terms. The bundled Mona Sans font uses the SIL Open Font License, and OpenAI Codex's review rubric in `packages/review` uses the Apache License 2.0. See [NOTICE](NOTICE.md) for details.

---

_Created by GitHub Design and Microsoft CoreAI Design_
