# Hub documentation

The [Hub overview](../README.md) distinguishes local development, configured hosted capabilities, opt-in services, and current limits.

- [Architecture](architecture.md): accepted stack, boundaries, and non-goals.
- [Routed frontend](frontend.md): connected routes, API contracts, and the signed-in workspace.
- [Route map](frontend.md#route-map): page URLs and compatibility redirects.
- [Code architecture conventions](backend-architecture.md): repositories, integrations, utilities, domains, ended sessions and access grants, database lock order, and response caching.
- [Coding conventions](coding-conventions.md): input from users and other systems, frontend layers, and interface rules.
- [Development](development.md): local API and frontend setup.
- [Deployment](deployment.md): production image, runtime roles, setup, and health.
- [Artifact storage](artifact-storage.md): provider selection and immutable byte storage.
- [GitHub Actions Builds](github-actions-builds.md): workflow events, dist and screenshot artifact contracts, and idempotent import.
- [Branch exclusions](branch-exclusions.md): configure excluded branch prefixes and make selected workflows honor them.
- [Build previews](build-previews.md): authenticated access, isolated Build origins, file behavior, screenshots, and bridge injection.
- [Build share links](share-links.md): local and hosted opt-in, Build-pinned public links, revocation, and the separate public preview session.
- [Public share reader](public-share-reader.md): export contract, per-request checks, and runtime settings for the isolated read-only reader.
- [Database](database.md): Prisma schema conventions, migrations, and the shared client.
- [Authentication and Hub sessions](authentication.md): provider-neutral proof, reusable administrator enrollment, admission, browser sessions, and existing-user administrator management.
- [Copilot connection](copilot.md): operator token configuration, fresh administrator authorization, durable connection state, and credential safety.
- [Microsoft Entra OIDC](entra-oidc.md): single-tenant application, app-role, client-authentication, and manual setup contract.
- [Logging](logging.md): application events, automatic request records, and payload safety.
- [Telemetry](telemetry.md): explicit OpenTelemetry spans, safe attributes, and process lifetime.
- [Background jobs](background-jobs.md): PostgreSQL queues, workers, schedules, setup, and test isolation.
- [Learning foundation](learning-foundation.md): local learning mode in Hub, one-time deployed setup, private storage, and secure command execution.
- [Decision-model control plane](decision-model-control-plane.md): repository settings, customer runtime contracts, bounded training, explicit promotion, and Build evaluation.
- [Review collaboration backend](review-collaboration.md): persisted threads, product APIs, authorization, deletion state, and the learning snapshot seam.
- [Repository Analytics](analytics.md): event retention, destination settings, access, and outbound delivery.
- [WebSocket updates](websockets.md): local broadcasts, subscriptions, access hooks, and connection limits.
- [Testing and operations](testing-and-operations.md): baseline checks and their limits.
- [Storybook](storybook.md): isolated page states, route-to-story map, and screenshot evidence.
- [Prototype canvas](prototype-canvas.md): the separately retained extension.
- [Prototype Controls](prototype-controls.md): shared Controls source and generated assets.

The [shared contributor guides](../../docs/README.md) apply across Replica.
