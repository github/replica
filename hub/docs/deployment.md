# Deploy Hub

The Hub image runs the frontend, API, and both workers together. With PostgreSQL, authentication, artifact storage, a connected GitHub App, and the documented preview settings, a deployment can sign users in, import GitHub Actions Builds, host previews, and store reviews. Public sharing remains off until an operator explicitly enables it, and decision-model training or inference requires a separate customer-operated runtime. Readiness proves configured dependencies are available; it does not prove repository access, artifact import, preview playback, review collaboration, or an external decision runtime end to end.

## Image and runtime

Build from the repository root with `docker build -f hub/Dockerfile -t replica-hub:check .`. When an npm proxy is required, add `--build-arg NPM_REGISTRY=https://YOUR_PROXY/`. This resolves locked dependency versions through that registry without changing the source lockfiles; the registry URL must not contain credentials. The image runs as a non-root user and contains compiled application code, migration tooling, and the separately installed `replica-learning` command. SQLite learning stores need persistent local storage at `/app/storage`; PostgreSQL learning stores do not. Publish and deploy the same image digest for setup and Hub.

Host npm configuration is not inherited by the image build. Without `NPM_REGISTRY`, the container needs public npm access. Where that access is not allowed, supply your approved proxy using the build argument above. Explicit scoped registry mappings in copied `.npmrc` files still apply.

Publishing is an explicit operator step, not a side effect of CI. From the approved checkout, authenticate to an authorized registry, then run `docker buildx build --file hub/Dockerfile --platform linux/amd64 --tag YOUR_REGISTRY/replica-hub:YOUR_COMMIT --push .`. Resolve the published digest with `docker buildx imagetools inspect YOUR_REGISTRY/replica-hub:YOUR_COMMIT` and give deployment the `registry/repository@sha256:...` reference, never the mutable tag.

### Release images

Maintainers publish a release image by publishing a GitHub Release tagged `hub-vX.Y.Z`. The [Hub release workflow](../../.github/workflows/hub-release.yml) then builds the image the same way as deployments, from the repository root with `hub/Dockerfile`, for `linux/amd64` and `linux/arm64`. It publishes one multi-architecture image to `ghcr.io/github/replica-hub`:

| Release | Image tags |
| --- | --- |
| Stable, such as `hub-v2.1.0` | `2.1.0`, `2.1`, `2` and `latest` |
| Prerelease, such as `hub-v2.1.0-rc.1` | `2.1.0-rc.1` only |

- The tag must be a semantic version with the `hub-v` prefix, at version 2 or later. Versions below 2 belong to the Rails Hub.
- The release's prerelease setting must match the tag.
- The workflow builds the commit the release event names, so the workflow must exist at that commit.
- `latest`, the major tag and the minor tag move only when the release is the newest stable version in that line. The workflow publishes one release at a time and checks the repository's `hub-v*` tags each time, so rerunning an older release, or releasing a patch for an older line, publishes its exact version without moving newer tags back.
- Image labels record the source, revision and version.

To cut a release, create a GitHub Release from `main` with a new `hub-vX.Y.Z` tag, using the Releases page or `gh release create hub-vX.Y.Z --target main --title "Hub vX.Y.Z" --notes-file NOTES.md`. Mark it as a prerelease only when the version has a prerelease suffix, such as `-rc.1`. Publishing the release starts the workflow. Check that it succeeds, then resolve the release digest with `docker buildx imagetools inspect ghcr.io/github/replica-hub:X.Y.Z`. If it fails, rerun it or publish a newer release; until then, its tag keeps older releases from moving the shared tags. The build jobs keep their image digests for 7 days, so **Re-run failed jobs** can finish publishing within that time. After that, use **Re-run all jobs**, which rebuilds the same commit.

Deploy a release by its digest, as above, not by a tag. Tags such as `2` and `latest` move to newer releases.

Images tagged `1.x` are the retired Rails Hub. They stay published but are not updated, and the TypeScript Hub does not import Rails records. The Rails source is preserved at the [`rails-final`](https://github.com/github/replica/tree/rails-final) tag; see [branch migration](../../docs/branch-migration.md#rails-hub-images).

The guided Azure setup stores each installation's inputs and deployment history in Azure, so another authorized operator can update it from a clean checkout. See [Deploying someone else's installation](../../infrastructure/README.md#deploying-someone-elses-installation).

| Setting                                                  | Contract                                                                                                                                       |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `RUNTIME_MODE`                                           | `api` for source development; the image defaults to `combined`. `on-demand`, `scheduled`, and `setup` are separate roles using the same image. |
| `HOST`, `PORT`                                           | Source defaults to `127.0.0.1:3001`; the image binds `0.0.0.0:3001`.                                                                           |
| `DATABASE_URL`                                           | PostgreSQL connection URL, required for combined, worker, and setup modes. Configure verified TLS for remote databases.                        |
| `DATABASE_RUNTIME_ROLE`                                  | Setup-only opt-in for separate database roles: exactly `replica_runtime`. See [database access](database.md#deployment-database-roles).        |
| `REPLICA_LEARNING_DATABASE_URL`                          | Optional protected URL for the separate learning runtime login. See [learning storage](learning-foundation.md#private-storage). |
| `REPLICA_LEARNING_MIGRATION_DATABASE_URL`                | Setup-only privileged URL for the package's learning schema migration. Never supply it to the running Hub. |
| `REPLICA_LEARNING_RUNTIME_ROLE`                          | Setup-only learning grants role: exactly `replica_learning_runtime`. |
| `CLIENT_DIRECTORY`                                       | Absolute directory containing built frontend assets and `index.html`; the image uses `/app/dist/client`. Leave unset for the development API.  |
| `SHUTDOWN_TIMEOUT_MS`                                    | Request and worker drain deadline, default 30000 milliseconds. Allow another five seconds for telemetry flushing.                              |
| `ON_DEMAND_JOB_CONCURRENCY`, `SCHEDULED_JOB_CONCURRENCY` | Independent worker concurrency, as described in [Background jobs](background-jobs.md).                                                         |
| `HUB_APPLICATION_ORIGIN`                                 | Exact public HTTP origin required with any authentication provider. Provider settings enable routes; any authentication setting also requires `DATABASE_URL`. A database-backed runtime with no provider configured disables retained provider authority and registers no authentication routes. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`                | GitHub App user-authorization credentials. Deployed Hubs read the secret from Key Vault secret `github-client-secret`. |
| `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID`            | GitHub App identity and the installation Hub uses for repository access. The App ID also identifies the organization-billed Copilot App. |
| `GITHUB_APP_PRIVATE_KEY_BASE64`                          | Single-line base64 encoding of the App's `.pem` private key, from Key Vault secret `github-app-private-key`; also used by Copilot when no PEM override is set. |
| `GITHUB_APP_PRIVATE_KEY`                                 | Optional PEM-encoded App JWT signing key for the organization-billed Copilot provider. When set, it takes precedence over `GITHUB_APP_PRIVATE_KEY_BASE64` for Copilot. The signer remains replaceable in code for future governed runtime composition. |
| `GITHUB_WEBHOOK_SECRET`                                  | The App's webhook secret, 20–2000 characters, from Key Vault secret `github-webhook-secret`. |
| `REPLICA_COPILOT_AUTHENTICATION`                         | `github-app-installation` for organization billing, or an explicit local mode. Hub never falls back between credential modes. |
| `REPLICA_COPILOT_GITHUB_ORGANIZATION`                    | Organization billed for Copilot requests. |
| `REPLICA_COPILOT_GITHUB_INSTALLATION_ID`                 | Numeric installation ID for the Hub GitHub App in that organization. |
| `GITHUB_PROVIDER_REVISION`                               | Positive configured adapter revision. Increment consecutively for configuration changes and before re-enabling a removed provider.             |
| `ENTRA_OIDC_ISSUER`, `ENTRA_OIDC_CLIENT_ID`              | Exact single-tenant Entra v2 issuer and application client ID. See [Microsoft Entra OIDC](entra-oidc.md).                                      |
| `ENTRA_OIDC_PROVIDER_REVISION`                           | Positive Entra adapter revision. Increment consecutively for configuration changes and before re-enabling a removed provider.                   |
| `ENTRA_OIDC_CLIENT_AUTHENTICATION`                       | Exactly `client-secret` or `managed-identity`; Hub never falls back between modes.                                                             |
| `ENTRA_OIDC_CLIENT_SECRET`                               | Local/test client secret when the selected mode is `client-secret`.                                                                            |
| `ENTRA_OIDC_MANAGED_IDENTITY_CLIENT_ID`                  | User-assigned managed identity client ID when the selected mode is `managed-identity`.                                                         |
| `HUB_AUTHENTICATION_ENCRYPTION_KEY`                      | Base64-encoded 32-byte key used only for short-lived authorization-attempt verifier state.                                                     |
| `HUB_BOOTSTRAP_SECRET`                                   | Reusable high-entropy secret, at least 32 characters, for administrator enrollment.                                                            |
| `HUB_TRUSTED_PROXY_HOPS`                                 | Exact protected proxy-chain length (1–10) for HTTPS sign-in. Defaults to 0 for direct HTTP loopback access.                                    |

Incomplete GitHub settings disable its provider and log setting names, not values; a complete but invalid GitHub configuration stops startup before changing provider authority. An administrator can open `/settings/github/setup` to see the callback, setup, and webhook URLs, which GitHub values are configured, and to test the App connection and sync repositories. The connection test also compares the installation's granted permissions with the [required permissions](github-actions-builds.md#requirements) and names any that are missing, with a link to the installation settings. GitHub delivers App webhooks to `/api/github/webhooks`; see [GitHub repository access](authentication.md#github-repository-access), including GitHub-only recovery. See [GitHub App](../../infrastructure/README.md#github-app) for Key Vault storage and rotation. Logging and optional tracing retain their existing [logging](logging.md) and [telemetry](telemetry.md) contracts.

Hub does not implement immediate per-user Entra lifecycle synchronization. Before changing or removing Entra configuration, review [App roles and membership](entra-oidc.md#app-roles-and-membership) for cached claims, the 12-hour session window, and the different blast radii of provider revision and removal controls.

The runtime serves built frontend navigation and static files on the API port. Unknown `/api` endpoints remain JSON 404 responses. Missing files with extensions do not return the frontend document. Browsers may keep content-hashed files under `assets/` for a year. The frontend document and unhashed files are revalidated on each request, so a deploy takes effect on the next page load.

`/api/health` is liveness. `/api/ready` returns 503 during initialization, shutdown, or a failed dependency check. In combined mode it requires both workers to initialize and a successful PostgreSQL query. Worker readiness records initialization only, not continuous consumer health: a later worker connection error can be logged while readiness still succeeds. The PostgreSQL query checks current database availability. When [artifact storage](artifact-storage.md) is configured, both API and combined modes also require its bounded, non-writing availability check. Readiness is an operational signal, not authorization.

On termination, combined mode stops all three roles and drains work within the configured deadline. A required role failing or stopping unexpectedly fails the container. Roles remain independently runnable for future deployments; cross-instance WebSocket delivery is not implemented.

### Azure startup secret retrieval

The Azure installation invokes `node dist/server/scripts/azure-entrypoint/index.js runtime`, `setup`, `provision`, or `provision-learning` instead of using platform-managed Key Vault references. Rebuild and publish the image from this source before applying these commands; earlier images do not contain this entrypoint. `AZURE_CLIENT_ID` explicitly selects the assigned workload identity. `AZURE_KEY_VAULT_SECRET_REFERENCES` is a non-secret JSON map of destination environment names to public-cloud HTTPS Key Vault secret URLs. The entrypoint validates all references, reads their values through the selected identity, and populates the workload's in-memory environment before importing its existing entrypoint. Retrieved secret values never enter Terraform inputs, Azure container configuration, or startup logs.

Runtime and setup require `DATABASE_URL`; setup may also receive `REPLICA_LEARNING_MIGRATION_DATABASE_URL`. Fresh provisioning requires exactly `DATABASE_URL`, `HUB_MIGRATION_PASSWORD`, `HUB_RUNTIME_PASSWORD`, and `HUB_LEARNING_PASSWORD`, with versioned URLs. Existing-install learning provisioning requires only `DATABASE_URL` and `HUB_LEARNING_PASSWORD`. Runtime may additionally reference validated configuration names, but references cannot replace deployment-owned fields or already-defined values. Retrieval has a shared 30-second startup deadline and cancellation support. Failure prevents workload imports and database work; it does not fall back to operator credentials, a system-assigned identity, or old environment values.

Versioned references make rotation explicit. An unversioned runtime/setup URL is resolved once at startup; there is no background refresh or automatic revision restart. Use the installation's serialized release procedure to load a rotated value. Source development, local image runs with directly supplied protected environment values, and the existing setup/provisioning scripts retain their original entrypoints and behavior.

The Azure entrypoint also supports the scoped [GitHub author repair and webhook checks](github-actions-builds.md#commit-authors). These maintenance targets load the same runtime secret references into their own process before importing the command.

### Public share reader

The same image runs the read-only [public share reader](public-share-reader.md) with `node dist/server/scripts/start-public-share-reader/index.js`. It is a separate deployment with its own settings and identity; never give it Hub's settings, which stop it at startup. The Azure installation runs it as an optional component, off by default, in its own Container Apps environment with a separate export storage account. Turning [public sharing](../../infrastructure/README.md#public-sharing) on with setup Update also sets Hub's `HUB_PUBLIC_SHARE_ENABLED`, `HUB_PUBLIC_SHARE_ORIGIN`, `HUB_PUBLIC_SHARE_STORAGE_ACCOUNT` and `HUB_PUBLIC_SHARE_STORAGE_CONTAINER`, plus `HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE=true` only for a non-production installation that accepts the shared-site override. Turning sharing off afterwards keeps `HUB_PUBLIC_SHARE_STORAGE_ACCOUNT` and `HUB_PUBLIC_SHARE_STORAGE_CONTAINER` with `HUB_PUBLIC_SHARE_ENABLED=false`, so Hub permanently revokes every existing export link and deletes the copies. Hub uses its existing managed identity for the export container. Sharing also needs complete GitHub sign-in, which setup Update checks before turning it on. Setup Update owns these settings; do not set them by hand or through the release workflow's runtime JSON.

## Setup before release

Run `npm run setup` from `hub/`, or invoke `node dist/server/scripts/setup/index.js` inside the image. Normal API and worker startup never runs setup.

The script holds a PostgreSQL session advisory lock across Prisma migrations, BullMQ migrations, schedule registration, and the optional learning schema migration and grants. While the lock connection is healthy, a competing setup fails without starting those steps. Losing that connection releases the lock immediately and requests termination of the current step; child termination can take up to five seconds. The lock alone cannot exclude another invocation during that interval. Setup waits for child cleanup and exits unsuccessfully; logs identify the step without exposing migration-tool diagnostics that could contain secrets.

Only setup scripts should modify migration and schedule state during a release. `npm run jobs:setup` remains a development-only shortcut that does not acquire the full release lock. Operational entry points live under `server/scripts/`; domains do not invoke them.

Migrations are not one transaction across schemas. Fix the failed step and retry setup before starting the new image. This repository-access upgrade requires a maintenance window: stop all old API and worker processes before setup and the new deployment. Older binaries do not enforce the new access fence. Application rollback changes the image, not the database schema; a rollback must also preserve the access policy.

The deployment orchestrator owns serialization of the complete release, including setup and rollout. It must retain exclusion after failure and confirm that prior setup executions and database work have stopped before allowing a retry. Do not invoke production setup outside that serialized procedure. The advisory lock is an additional check for concurrent setup, not a replacement for release serialization or a guarantee of exactly-once jobs. Release orchestration must also define old/new worker overlap. See [Background jobs](background-jobs.md#schedules-and-delivery-guarantees).

## Scope and evidence

The image sets file modes for copied runtime inputs so setup and startup can read them as the non-root image user, even when the build checkout is private. CI checks the image against disposable PostgreSQL, including setup, frontend/API serving, readiness, and termination. Set `NPM_REGISTRY` when running `node hub/script/check-image/index.ts` locally if the build requires a proxy. This is not a supported local-production installation. Use the [development guide](development.md) for local development.

The [Azure reference installation](../../infrastructure/README.md) uses Terraform and a serialized maintenance-window release. Its protected GitHub Actions workflow builds the reviewed commit and updates one non-production installation through OIDC without receiving application secret values. It supplies public GitHub identifiers directly and credential references through Key Vault; configure the exact Container Apps proxy-chain length before enabling authentication.

An actual cloud deployment must additionally verify credentials, networking, data survival, backup and restore, domain configuration, and release ordering in an authorized environment. Never commit secrets, tenant-specific parameter files, or generated service addresses.
