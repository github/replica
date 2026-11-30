# Shared deployments: deploying someone else's installation

Any authorized operator, or an automated deployment identity, can update an installation that another person created. They need only a clean checkout, their own Azure sign-in, and the access listed below. The first operator's laptop is no longer the only copy of the installation's settings.

This note records the design. The operator runbook is [Deploying someone else's installation](../README.md#deploying-someone-elses-installation).

## What was blocking a second operator

- **Settings lived on one laptop.** Update read the installation configuration and `installation.tfvars.json` from the first operator's `infrastructure/.local/` folder.
- **Terraform granted access to whoever ran it.** The foundation's `Key Vault Secrets Officer` and `AcrPush` grants, and the installation storage grant, used the caller's object ID. When someone else ran Update, Terraform planned to replace those role assignments, and the wizard's no-replacement guard stopped the deployment.
- **Locks didn't say who held them.** A retained lease showed no owner, operation or age, so a second operator couldn't tell an abandoned lock from a live run.
- **Old runs could deploy old settings or code.** A wizard started days earlier, or a stale checkout, could overwrite a newer deployment without noticing.

## Shared inputs

The canonical inputs for an installation are stored next to its Terraform state, in the existing state account, as one JSON blob:

```text
replicastate<hash> / terraform / <installation>/installation.json
```

This keeps the inputs behind the same Entra authentication, Blob data role, versioning and 14-day soft deletion that already protect Terraform state. It adds no new Azure product. Every write is conditional: a first publish uses `If-None-Match: *`, and later writes use `If-Match` with the ETag that the run read. Two people therefore can't silently overwrite each other; the second write fails and nothing is replaced. Blob versions keep every earlier copy.

```json
{
  "version": 1,
  "revision": 4,
  "updatedAt": "2026-11-29T18:02:11.000Z",
  "updatedBy": "operator@example.com",
  "config": { "version": 1, "cloud": "azure", "name": "...", "owner": "...", "azure": { "...": "..." } },
  "terraformInputs": { "...": "the complete installation.tfvars.json" },
  "lastDeployment": {
    "id": "...", "operation": "update", "result": "succeeded",
    "startedAt": "...", "finishedAt": "...", "operator": "...",
    "sourceCommit": "<40 hex>", "sourceDirty": false, "image": "<registry>/replica-hub@sha256:..."
  }
}
```

`config` is the saved wizard configuration. `terraformInputs` is the full generated `installation.tfvars.json`. It contains public settings and Key Vault **references** (vault IDs and secret URLs), never secret values. The existing input validation already rejects credential-named plain settings, and loading a shared record runs that same validation. The PostgreSQL administrator password stays in Key Vault and is passed to Terraform only through the process environment.

The local files become a cache:

- **Update and post-setup** read the shared record first. If this machine has no copy, the wizard writes the shared configuration and inputs locally. If the local copy differs, the interactive wizard lists the differing settings and asks before replacing them. It keeps a private `.bak` copy of the local files. Unattended runs stop instead.
- **A run checks again under the lease.** After acquiring the installation lease, Update rereads the record. If its ETag changed since the run loaded it, someone else deployed in between, and the run stops before building or applying anything.
- **Success publishes.** A successful Update, Create, or post-setup configuration publishes the new inputs with `If-Match`, while Update still holds the installation lease.
- **Create refuses an existing record.** If an installation with the same name and subscription already has shared inputs, Create stops and points to Update.

## Deployment record

Each Create or Update writes a run record next to the inputs:

```text
replicastate<hash> / terraform / <installation>/deployments/<started-at>-<run-id>.json
```

The record is written as `started` once the run holds the installation lease, and finished as `succeeded` or `failed`. It holds the operator, start and finish times, source commit, whether the working tree was dirty, the image digest, and a GitHub Actions run URL when one is available. Successful runs also copy their record into `lastDeployment`.

Terraform also tags the Hub Container App with `replica_source_commit`, `replica_deployed_by`, and `replica_deployed_at`, through the new optional `release_record` variable. The portal therefore shows the same answer. Tags change in place and never replace the app. The running image digest is already visible on the app.

`npm run setup:server -- --status` prints the shared inputs, the last deployment, recent runs, both locks, and whether the signed-in identity has the access below. It is read-only.

## Locks and takeover

The two existing locks are unchanged: the installation lease on `terraform/<installation>/installer.lock`, and the release lease on `releases/deployment.lock` in the installation storage account. Neither is ever cleared automatically or by an unattended run.

While a wizard holds the installation lease, it records itself in the lock blob's metadata: operator, activity (Create, Update, or post-setup), run ID and start time. It refreshes that metadata every five minutes. Azure's `Last-Modified` time on the blob is the heartbeat, so a different clock on the holder's machine can't make a lock look fresh or stale.

```mermaid
flowchart TD
  A[Update finds a retained lock] --> B[Show holder, activity, start time and last activity]
  B --> C{Holder active in the last 15 minutes?}
  C -- yes --> D[Refuse to clear: ask the holder to exit, or wait]
  C -- no --> E[Existing safety checks: Terraform state, jobs, revisions, replicas]
  E -- blocked --> F[Show blockers; optional guided Hub stop]
  E -- clear --> G[Confirm no installer, release or database session is running]
  G --> H[Break only the selected lease, verify unlocked, continue]
```

The existing guided recovery (**Clear lock and continue (after safety checks)**) is the takeover path. Its Azure checks can't see a wizard that is building an image or waiting at a prompt. A recently refreshed heartbeat is therefore an additional blocker, both for clearing a lock and for the guided Hub stop. A holder that crashed or a laptop that went to sleep stops refreshing, and the lock becomes clearable after 15 minutes of inactivity once the other checks pass. A holder whose process is still running, even at a prompt, must exit first. Leases from before this change have no holder metadata; recovery shows them as "holder not recorded".

The wizard rechecks that it still holds its own lease before the maintenance release and before publishing. If someone broke it, the run stops.

A guided `--break-stale-lock` flag was considered and not added. The interactive recovery above already provides the checks and confirmation. A flag would invite unattended use, which must never clear a lock.

## Stale runs and older source

- The ETag recheck under the lease stops an old wizard from deploying after someone else has deployed.
- The deployment review compares the checkout with `lastDeployment.sourceCommit`. If the deployed commit is present locally but isn't an ancestor of `HEAD`, the review warns that this is a rollback. Unattended runs refuse it. If the commit isn't in the local history, for example a shallow clone, the review says that ancestry couldn't be checked.

## Required access

The deployment identity no longer has to be the identity that created the installation. Terraform keeps its three deployment grants on the principal that first created them (`lifecycle { ignore_changes = [principal_id] }`). Every other operator gets access through ordinary role assignments, preferably to one Entra security group per environment, for example "Replica Hub Staging operators". Changing the principal on those original grants is a separately reviewed access change, not part of Update.

| Scope | Role | Used for |
| ----- | ---- | -------- |
| State storage account `replicastate<hash>` | Storage Blob Data Contributor | Shared inputs, deployment records, Terraform state, installation lease |
| State resource group `<installation>-state` | Contributor | Reapplying versioning and soft-delete settings |
| Foundation resource group `<installation>-foundation` | Contributor | Terraform reconciliation of the registry and vault |
| Key Vault `replica-<hash>` | Key Vault Secrets Officer | Reading database URL references and creating named secrets |
| Container registry `replicahub<hash>` | AcrPush | Publishing the Hub image |
| App resource group | Owner, or Contributor plus a condition-scoped Role Based Access Control Administrator | Terraform-managed apps, jobs and workload grants |
| Installation storage account `<installation without dashes>hub` | Storage Blob Data Contributor | Release lease and Terraform's `deployment.lock` |
| Reader resource group `<installation>-preview` (when the private prototype service exists) | Same as the app resource group | Reader app and its grants |

Subscription-wide provider registration isn't needed once an installation exists. Privileged Identity Management eligibility works; activate the roles before running setup.

Before approval, Update calls Azure's read-only effective-permissions API (`Microsoft.Authorization/permissions`) at each scope above. That result includes group membership and inherited assignments. Missing actions or data actions are listed with the role and scope to request. Interactive runs wait so you can activate access and recheck; unattended runs stop. The check runs only once shared inputs exist, which means a complete deployment has happened. The state account's own grant check now includes group membership, so a group grant doesn't make the wizard create a personal one.

## Migrating the current Staging and Production installations

Nothing changes in Azure until an operator acts. Each installation's current operator does this once, from the machine that has its saved inputs, after updating to this branch:

1. Run `npm run setup:server -- --config <saved config> --publish-inputs`. The command checks the saved inputs against the running Hub: the image, each runtime setting and each secret reference must match. It also checks that no installation lease is held. It then creates `installation.json` with a create-only write. It changes nothing else. A mismatch stops it and names the settings that differ, without printing their values.
2. Alternatively, run a normal Update. A successful Update publishes the inputs it just deployed.
3. Ask an administrator to grant the operators group the roles above, and have the second operator run `--status` to confirm access.

The first Update after this change shows no role-assignment changes for the original operator. `ignore_changes` is a no-op until someone else runs Terraform.

## Automated operators

A GitHub Actions job can use the same contract, with no local state:

```sh
npm run setup:server -- --config .local/staging.json \
  --subscription "$AZURE_SUBSCRIPTION_ID" --installation "$INSTALLATION_NAME" \
  --non-interactive --approve-deployment
```

When the configuration file is missing, the wizard loads it and the inputs from Azure. The federated identity needs the same roles; add it to the operators group or assign them directly. Records name it by its application (client) ID, with the run URL. Unattended runs never clear locks, never replace a differing local copy, refuse a source rollback, and fail if another operator deployed after the run started. Use a full clone (`fetch-depth: 0`) so the ancestry check can run, and a workflow concurrency group per environment.

These are inputs to the separate CI/CD design, not workflows in this repository. That design still has to check two things in a real tenant: Terraform's Azure CLI authentication under a federated service principal, and Docker Buildx on the runner. The existing `Deploy Hub to Azure development` workflow keeps its own inputs, and its releases drop the deployment tags until it adopts this path.

## Not changed

- No destroy plans, no state rewrites, and the existing `prevent_destroy`, no-delete and no-replace guards are unchanged.
- Secrets stay in Key Vault; nothing secret is added to shared inputs, records, tags or lock metadata.
- Configuration-only runs and local drafts stay local. A draft from someone else's machine can't be resumed elsewhere; the second operator starts a new Update.
