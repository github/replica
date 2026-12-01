# Replica Hub

Hub is being rebuilt on `build/hub/new` using TypeScript, Express, React, Vite, and Vitest. The branch supports local development and a configured hosted deployment, but it still awaits integration into `main` and is not a production-readiness guarantee.

Signed-in members can browse repositories, preview Builds and templates, create a prototype brief, and review a saved Build. Hub uses the Express API and PostgreSQL. [Storybook](docs/storybook.md) renders pages with sample data without the API.

Contributors can use PostgreSQL and Prisma locally or in the devcontainer. The backend provides:

- A provider-neutral identity foundation and configured [GitHub authentication](docs/authentication.md).
- PostgreSQL-backed [background jobs](docs/background-jobs.md) with separate on-demand and scheduled workers. A scheduled job reconciles the GitHub App installation's repositories.
- Explicit server-side [telemetry spans](docs/telemetry.md).
- Authenticated [WebSocket updates](docs/websockets.md) for saved review activity.

Hub builds local branches from committed checkouts or [imports Builds from GitHub Actions](docs/github-actions-builds.md). Repository roles govern hosted listings, analytics, audit, and public sharing. [Review collaboration](docs/review-collaboration.md) includes an Inbox, and the [Replica extension](docs/prototype-canvas.md) can pair with Hub. Hosted public sharing and analytics delivery are off by default. Decision-model training and inference require an explicitly configured customer-operated runtime.

The [deployment runtime](docs/deployment.md) packages the frontend, API, and workers in one image, with a separate release setup script. The [Azure installation](../infrastructure/README.md) configures one named non-production installation; Replica does not provide a managed hosting or decision-runtime service.

Use [Development](docs/development.md) to start the API and frontend, and [Routed frontend](docs/frontend.md) for connected routes and the division between UI and backend work. Review [Architecture](docs/architecture.md), [code architecture conventions](docs/backend-architecture.md), and [coding conventions](docs/coding-conventions.md) before adding behavior.

The prototype extension and build action consume shared canvas and Controls source under [client/](client/). They remain separate projects.
