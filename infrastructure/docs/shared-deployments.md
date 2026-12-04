# Shared deployments

Any authorized operator, or an automated deployment identity, can update an installation that someone else created. They need a clean checkout, their own Azure sign-in, and the [required access](#required-access). This guide explains how setup stores each installation's inputs and deployment history in Azure, and how it coordinates operators. For the steps, see [Deploying someone else's installation](../README.md#deploying-someone-elses-installation).

## Shared inputs

An installation's inputs are stored next to its Terraform state, in the installation's state storage account:

```text
replicastate<hash> / terraform / <installation>/installation.json
```

The same Entra authentication, Blob data role, versioning and 14-day soft deletion protect it as the Terraform state. The file contains:

| Field | Contents |
| ----- | -------- |
| `config` | The saved setup configuration: target, owner, npm proxy, and the private prototype service and public sharing choices. |
| `terraformInputs` | The complete `installation.tfvars.json`: public settings and Key Vault references (vault IDs and secret URLs). |
| `lastDeployment` | The most recent successful run's [deployment record](#deployment-records). |
| `revision`, `updatedAt`, `updatedBy` | Which version this is, when it was written and by whom. |

Secret values are never stored. Loading the file runs the same validation as the local inputs, which rejects credential-named plain settings. The PostgreSQL administrator password stays in Key Vault and reaches Terraform only through the process environment.

Every write is conditional on the version that was read. Setup creates the file with `If-None-Match: *` and updates it with `If-Match` and the ETag it read. When two operators write at once, the second write fails and nothing is replaced. Blob versions keep earlier copies.

### This machine's copy

The files under `infrastructure/.local/` are a cache of the shared inputs. A private `shared-inputs-base.json` in the installation workspace records which shared version the local copy was loaded from or last published as.

- **No local copy.** Update writes the shared configuration and inputs locally.
- **Local edits on top of the current version.** When the record matches the current shared version, local differences are this operator's edits. Update lists them by name in the deployment review, deploys them and publishes them after success.
- **A copy based on an older version, or never loaded.** The interactive wizard lists the differing settings by name and asks before replacing the local copy. It keeps a private `.bak` copy of each replaced file. Unattended runs stop.

Comparisons cover only settings the operator owns. Setup regenerates the image, database secret references, target fields and release record on every run, and derives the private prototype service and public sharing settings from their saved choices. A failed run's leftover values therefore don't count as edits.

### When setup reads and writes them

- Before the review, Update reads the shared inputs and compares them with this machine's copy. If the identity can't read them yet, for example during a first installation that was interrupted, setup continues and checks again later.
- After acquiring the installation lease, Update reads the version again. If it changed, or if a record now exists that couldn't be read before the review, the run stops before building or applying anything.
- After a successful Create or Update, setup publishes the inputs it applied while it still holds the installation lease. Once the maintenance release succeeds, a failure in the read-only verification that follows doesn't undo this: setup still records the deployment, publishes the inputs and frees the installation lease, then exits with an error naming the released image and what's left to check. Post-setup checks the version under its leases and publishes after a successful configuration change, before releasing them. Restart Hub applies no saved inputs and publishes nothing.
- Create stops when the installation already has shared inputs.

## Deployment records

Each Create or Update writes a record next to the inputs:

```text
replicastate<hash> / terraform / <installation>/deployments/<started-at>-<run-id>.json
```

The record is written as `started` once the run holds the installation lease. It is finished as `succeeded`, with the image, as soon as the release succeeds, or as `failed`. It holds the operator, start and finish times, source commit, whether the working tree had uncommitted changes, the image digest, and the GitHub Actions run URL when there is one. A run that was cancelled may stay `started`.

The optional Terraform input `release_record` tags the Hub Container App with `replica_source_commit`, `replica_deployed_by` and `replica_deployed_at`. Tags change in place and never replace the app. Post-setup's plan check accepts changes to these three tags only.

`npm run setup:server -- --status` prints the shared inputs, the last deployment, recent runs, both locks, and whether the signed-in identity has the required access. It changes nothing.

## Locks and takeover

Setup uses the installation lease on `terraform/<installation>/installer.lock` and the release lease on `releases/deployment.lock` in the installation storage account. It never clears either lock automatically, and unattended runs never clear them.

A wizard that acquires a lease writes the operator, activity, run ID and start time to the lock blob's metadata. It rewrites them every five minutes. Lock age comes from Azure's `Last-Modified` time on the blob, so the holder's clock doesn't matter; the age is compared with the recovering machine's clock, which must be roughly correct.

```mermaid
flowchart TD
  A[Update finds a retained lock] --> B[Show holder, activity, start time and last activity]
  B --> C{Holder active in the last 15 minutes?}
  C -- yes --> D[Refuse to clear: ask the holder to exit, or wait]
  C -- no --> E[Safety checks: Terraform state, jobs, revisions, replicas]
  E -- blocked --> F[Show blockers; optional guided Hub stop]
  E -- clear --> G[Confirm no installer, release or database work is running]
  G --> H[Break only the selected lease, verify it is unlocked, continue]
```

The recent-activity check covers what Azure can't see, such as a run that is building an image or waiting at a prompt. It blocks both clearing the lock and the guided Hub stop. A holder whose process crashed, or whose computer went to sleep, stops refreshing the lock, so it can be cleared after 15 quiet minutes once the other checks pass. A run that is still open, even at a prompt, must be exited first. When a machine resumes its own lease, proven by renewing it, its earlier heartbeat isn't a blocker. Before a run releases a lease, it marks its record as released. Leases taken by the release command or by earlier installer versions therefore show their holder as not recorded.

A run checks that it still holds its installation lease before the maintenance release and before publishing. If someone else cleared the lease, the run stops.

## Stale runs and older source

- The version check under the lease stops a run from deploying after someone else has deployed.
- The deployment review compares the checkout with `lastDeployment.sourceCommit`. If that commit is present but not an ancestor of `HEAD`, the review warns that the run rolls back the deployment, and unattended runs refuse. If the commit isn't in the local history, the review says ancestry couldn't be checked, and unattended runs refuse.
- Ancestry proves nothing when the record doesn't describe what runs now. The review warns, and unattended runs refuse, when the last recorded deployment included uncommitted changes, or when Hub runs a different image from that deployment, for example after a release by another path. One interactive Update from a pushed commit records a known baseline again. If a run released and recorded its image but couldn't publish, `--publish-inputs` from that machine shares its inputs with that record instead.

## Required access

Terraform keeps its three deployment grants on the principal that first created them (`lifecycle { ignore_changes = [principal_id] }`): `Key Vault Secrets Officer` and `AcrPush` in the foundation, and the installation storage grant. Other operators get access through ordinary role assignments, preferably to one Entra security group per installation. Changing the principal on those original grants is a separate, reviewed access change.

| Scope | Role | Used for |
| ----- | ---- | -------- |
| Subscription | Reader | Finding the installation, provider registration and regional PostgreSQL capability checks |
| State storage account `replicastate<hash>` | Storage Blob Data Contributor | Shared inputs, deployment records, Terraform state, installation lease |
| State resource group `<installation>-state` | Contributor | Reapplying versioning and soft-delete settings |
| Foundation resource group `<installation>-foundation` | Owner, or Contributor plus Role Based Access Control Administrator | Terraform reconciliation of the registry and vault, and grants to individual secrets and the registry |
| Key Vault `replica-<hash>` | Key Vault Secrets Officer | Reading database URL references and creating named secrets |
| Container registry `replicahub<hash>` | AcrPush | Publishing the Hub image from this machine with `--local-image-build`. Building it in Azure uses ACR Tasks, which the foundation group role above already allows; the access check requires those actions only for builds in Azure. |
| App resource group | Owner, or Contributor plus Role Based Access Control Administrator | Terraform-managed apps, jobs and workload grants |
| Installation storage account `<installation without dashes>hub` | Storage Blob Data Contributor | Release lease and Terraform's `deployment.lock` |
| Reader resource group `<installation>-preview`, when it exists | Owner, or Contributor plus Role Based Access Control Administrator | Reader app and its grants, whatever the saved choice |
| Public sharing resource group `<installation>-share`, when it exists | Owner, or Contributor plus Role Based Access Control Administrator | Share reader app, export storage and their grants, whatever the saved choice |

Turning on the private prototype service (its reader or publishing) or public sharing for the first time creates its resource group. That Update needs Owner, or Contributor plus Role Based Access Control Administrator, on the subscription. Limit Role Based Access Control Administrator with a condition where your policy allows. Registering providers isn't needed once an installation exists; Reader is enough to check them. Privileged Identity Management eligibility works; activate the roles before running setup.

Before the review, Update checks these scopes with Azure's read-only effective-permissions API (`Microsoft.Authorization/permissions`). The result includes group membership and inherited assignments. Missing actions or data actions are listed with the role and scope to request. Interactive runs wait while you get access and then recheck; unattended runs stop. The check runs once shared inputs exist. The state account's own grant check also counts group membership, so a group grant doesn't make setup create a personal one.

## Automated operators

A GitHub Actions job uses the same contract with no local files:

```sh
npm run setup:server -- --config .local/YOUR_CONFIG.json \
  --subscription "$AZURE_SUBSCRIPTION_ID" --installation "$INSTALLATION_NAME" \
  --non-interactive --approve-deployment
```

When the configuration file is missing, setup loads it and the inputs from Azure. The federated identity needs the same access; add it to the operators group or assign the roles directly. Records name it by its application (client) ID, with the run URL.

Unattended runs:

- never clear locks;
- never replace a differing local copy;
- refuse a rollback, a deployed commit missing from the checkout's history, or a running deployment whose source isn't recorded;
- stop if another operator deployed after the run started.

Use a full clone (`fetch-depth: 0`) and a workflow concurrency group per installation. Before relying on this path, check two things in a real tenant: Terraform's Azure CLI authentication under a federated service principal, and Docker Buildx on the runner. The [`Deploy Hub to Azure development`](../README.md#protected-github-actions-deployment) workflow keeps its own inputs and doesn't set `release_record`.

## Safeguards that still apply

- Setup never plans a destroy or rewrites Terraform state, and the `prevent_destroy`, no-delete and no-replace guards still apply.
- Secrets stay in Key Vault. Shared inputs, records, tags and lock metadata contain no secret values.
- Configuration-only runs and setup drafts stay on the machine that made them. Another operator starts a new Update instead of resuming someone else's draft.
