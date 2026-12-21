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

Replica helps product teams turn ideas into interactive prototypes using their own components, patterns, and tools. Replica helps teams bring those resources and approved guidance together into a design harness for Copilot. People across design, product, and engineering can describe a change in the GitHub Copilot app, try it locally, and review it with their team and users.

With consent, [Replica learning (preview)](packages/learning/README.md#what-the-first-loop-does) can suggest guidance from agent chats, Hub review comments, and Pick & polish notes. A person reviews and approves each suggestion before a connected agent can recall it in future prototypes. That gives teams a way to build on earlier work and spend more time testing assumptions and working through new questions. Your team still decides what should ship and how to build it.

Replica is MIT-licensed. You can prototype locally without a server. Hub adds an optional shared service for sign-in, saved Builds, previews, reviews, and deployment.

<img width="1920" height="1080" alt="Create a prototype in a repository with an AI agent, preview and refine it in the Replica canvas, then optionally publish and share it through Hub." src="https://github.com/user-attachments/assets/2da66753-ba77-4f64-9b45-f43c90751ec3" />

## Try Replica

Explore Replica before setting anything up.

[<img width="480" height="360" alt="Watch the Replica introduction on YouTube" src=".github/assets/replica-introduction-thumbnail.jpg" />](https://www.youtube.com/watch?v=J2Z28CwIfsA)

Catch up with the December 2026 [live webinar recording](https://www.youtube.com/watch?v=x8mSJjbfLeo)

## Get started with Replica

Choose the path that fits. Local prototyping works without Hub.

**Not sure where to start?** Run `npm start` from the repository root to open the Replica Welcome page and choose a guided setup path.

### Prototype locally

Follow [Create your first local prototype](docs/local-prototyping.md) to try Replica on your own, or [Get started with Replica](docs/getting-started.md) to join your team's repository. Both paths use a local preview and do not require Hub. To try Replica learning on a prototype, follow the [learning setup guide](packages/learning/README.md#try-it); it works without Hub.

### Set up your team's design harness

Follow [environment setup](docs/prototype-environment.md) to create a shared prototype repository with your team's components, design-system guidance, and starting pages, then connect it to the Replica canvas. You can also include accessibility guidance and tools your team already uses. This local team setup does not require Hub. For help creating a new repository or adapting an existing one, point your agent at [prototype repository setup](processes/prototype-repository-setup.md).

### Use Hub with an existing repository

Connect an existing GitHub repository to Hub and configure a compatible [GitHub Actions workflow](hub/docs/github-actions-builds.md). You do not need the Replica starter or canvas. Your team operates Hub; Replica does not provide managed hosting. See [Hub deployment](hub/docs/deployment.md).

With Hub, signed-in members who can access a repository can comment on internal links and use History to open earlier Builds. Public links show one selected Build without sign-in or comments when sharing is enabled. Hub can send selected prototype, Build, and review events to connected analytics services, but it does not track activity inside previews. See [Hub sharing](hub/docs/share-links.md#internal-and-external-links) and [Hub analytics](hub/docs/analytics.md).

**How did setup go?** [Share your feedback](https://survey.alchemer.com/s3/9055055/Replica-feedback). It helps us make Replica easier to start.

### Have Copilot help you get started

Paste this prompt into the GitHub Copilot app, and Copilot will guide you:

```text
Read the Replica README at https://github.com/github/replica. Ask which getting-started path fits my needs, then guide me through it step by step.
```

### What you need

**Local prototyping** uses the GitHub Copilot app, Git, and Node.js with npm. The canvas preview runs on macOS, Linux, and Windows; Windows has [startup and policy limitations](.github/extensions/replica-prototype/README.md#start-a-dev-server). Each guide lists its exact requirements.

**A shared Hub** is a service your team deploys and configures. It requires PostgreSQL, artifact storage, a sign-in provider, and a GitHub App. See [Hub deployment](hub/docs/deployment.md).

### Copilot requirements

- **App and sign-in:** the documented canvas workflow uses the GitHub Copilot app and requires GitHub sign-in.
- **Model access:** use GitHub-hosted models with a Copilot plan, or [connect your own model provider](https://docs.github.com/en/copilot/how-tos/github-copilot-app/use-byok-models) without a Copilot plan.
- **Your own provider:** this option is in public preview and subject to change. The provider's costs and terms apply.
- **Local preview:** the starter and canvas work without a Hub connection.

## Data and privacy

Keep credentials and real customer data out of prototype repositories. GitHub services and your selected AI provider have their own data handling and terms.

Replica learning keeps the chats it learns from in `.replica/learning/` inside your prototype checkout. It saves them only after you agree, and only while Git ignores that folder.

Hub stores users, repository access, prototype metadata, imported Build artifacts, reviews, and activity when an operator configures its database, authentication, and artifact storage. Local development can use a fixed local identity and filesystem storage; a hosted installation can use GitHub or Microsoft Entra sign-in and managed storage. Public sharing, analytics delivery, and integration with a customer-operated decision runtime are separate opt-ins. See [Hub status](hub/README.md), [deployment](hub/docs/deployment.md), and [decision-model control plane](hub/docs/decision-model-control-plane.md).

Hub remains under active development. The Azure path is a reference installation for a named non-production environment, not a managed Replica service or a production-readiness guarantee. Operators remain responsible for credentials, networking, backups, domains, and release operations.

## Support and contributions

Replica is under active development and maintained by GitHub staff. See [Support](SUPPORT.md) for help and questions, or [report a bug](https://github.com/github/replica/issues). Support is limited to the resources described in the support policy.

Tried Replica? [Share your experience](https://survey.alchemer.com/s3/9055055/Replica-feedback).

Contributions are welcome. Read [Contributing](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md) before participating.

**Report security vulnerabilities privately**, not through public issues or discussions. Follow the [security reporting instructions](SECURITY.md).

## License

This project is licensed under the MIT open source license. See [LICENSE](LICENSE) for the full terms. The bundled Mona Sans font uses the SIL Open Font License; see [NOTICE](NOTICE.md).

---

_Created by GitHub Design and Microsoft CoreAI Design_
