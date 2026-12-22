# Hub database

Hub uses PostgreSQL and Prisma.

[Background jobs](background-jobs.md) use the same database with BullMQ-owned tables and functions in the `bullmq` schema. Prisma does not own those objects. `npm run setup` applies Prisma migrations before BullMQ setup and schedule registration.

[Compose](../.devcontainer/compose.yaml) pins the development database image. [package.json](../package.json) pins the Prisma packages to the same version. Dependency updates must follow the [seven-day dependency policy](../../docs/testing-and-review.md#update-dependencies).

Hub supports PostgreSQL 17 and 18. Hub CI runs database tests on both majors, and the devcontainer uses 18. The Azure installation accepts both; it defaults to 17. Choose a stable supported major available from both Azure Database for PostgreSQL and Amazon RDS or Aurora. Managed services can offer different patch releases. When adding or dropping a major, update the Hub CI matrix, the Azure input checks and Terraform variable validation, and this section together.

## Schema conventions

[prisma7.config.ts](../prisma7.config.ts) loads the entire `schema/` directory. Organize schema files as follows:

- Keep the generator and datasource in `schema/schema.prisma`.
- Put each model in a kebab-case `.prisma` file and each enum in a kebab-case `.enum.prisma` file.
- Store migrations in `schema/migrations/` and commit them with their schema changes. Prisma applies migrations in folder-name order, so give each folder a unique UTC timestamp later than every existing migration. Do not reuse or future-date a timestamp.

In December 2026, migration folders with future or duplicate timestamps were renamed. [Reordered migration history](#reordered-migration-history) explains how setup updates databases that applied the old names.

Assign schema and enum values to the earliest accepted stack layer that needs them, including an imminent dependent layer with an agreed contract. Do not add speculative product values without an accepted consumer.

Use singular PascalCase model and enum names. Follow these field and table conventions:

- Map every model to a plural `snake_case` table with `@@map`.
- Use camelCase Prisma fields. Map database columns to `snake_case` with `@map` when their names differ, including foreign keys.
- Give every table a UUID `id` primary key and `created_at` and `updated_at` timestamp columns.
- Use PostgreSQL's native UUID type for primary and foreign keys.

Canvas connection records are a documented exception. The extension's interface uses numeric IDs, so `canvas_grants` uses a serial `id`, and `users`, `repositories`, and `prototypes` have serial `canvas_id` columns. These numbers are references only. Every canvas grant lookup also requires the grant's token or refresh digest or the owning membership, and canvas responses are built only after that check. Do not use a canvas ID as proof of access. `canvas_grants` has no `updated_at` and `canvas_pairings` has no timestamps because their lifecycle columns (`expires_at`, `approved_at`, `consumed_at`, `last_active_at`, `inactive_at`, and `revoked_at`) record each change.

Order each model's sections as ID columns, relations, attribute columns, and timestamp columns. Put the table mapping last. Keep comments for sections that are present. This example shows the required structure; it does not define a product model:

```prisma
model Folder {
  // ID columns
  id       String  @id @default(uuid()) @db.Uuid
  parentId String? @map("parent_id") @db.Uuid

  // Relations
  parent   Folder?  @relation("FolderTree", fields: [parentId], references: [id])
  children Folder[] @relation("FolderTree")

  // Attribute columns
  name String

  // Timestamp columns
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt DateTime @default(now()) @updatedAt @map("updated_at") @db.Timestamptz(3)

  @@map("folders")
}
```

`uuid()` generates UUIDs through Prisma. `@updatedAt` updates timestamps on Prisma writes, not through a database trigger. Raw SQL writers must supply UUIDs and maintain `updated_at` themselves. Use timezone-aware timestamps for stored instants.

## Shared client

Import `prisma` from `server/integrations/prisma/index.ts` rather than constructing clients in each caller. The integration uses Prisma's [documented global cache pattern](https://www.prisma.io/docs/orm/v7/more/troubleshooting/nextjs#avoiding-multiple-prisma-client-instances) to reuse one client across development module reloads. Production uses the module instance without setting the global variable.

The integration requires `DATABASE_URL` and reads `.env` when present. Do not import server database code into the frontend. Keep queries in repositories and follow the [import boundaries](backend-architecture.md#import-boundaries). Domains may pass the shared client into repository functions; repositories must not import integrations directly.

## Schema changes

Run these commands from `hub/`:

```sh
npm run db:validate
npm run db:migrate -- --name describe_the_change
npm run db:generate
```

`npm run db:drift` checks that applying the committed migrations produces the Prisma schema. It needs `SHADOW_DATABASE_URL` set to an empty database that it can reset; see [Testing and operations](testing-and-operations.md#migration-drift). Hub CI runs it before the database tests.

`npm ci` also generates the client. Generated TypeScript lives under the ignored `server/generated/prisma/` directory and compiles with the API. Schema validation and generation do not require a running database or `DATABASE_URL`; migration and database commands require both. Generate again after changing a schema.

Use `db:migrate` only with a local development database. It needs permission to create a shadow database to calculate migrations. `npm run db:deploy` applies committed migrations without creating new ones; database tests use this command so constraints in committed migrations are exercised. It is not a production deployment setup. `npm run db:studio` opens Prisma's database editor and should be used only with an intended development database.

Prefer idiomatic Prisma operations for ordinary create, read, update, and delete behavior. Use raw SQL only for a named semantic Prisma cannot express, such as row locks, `SKIP LOCKED`, atomic returning behavior, partial-index behavior, or database-owned time. Cover that semantic with a focused PostgreSQL test.

Keep ordinary value and shape validation in application code. Add a database guard only for a named cross-writer, concurrency, or history invariant that every writer must preserve. Document the invariant and cover its rejection behavior.

For prototypes, one active branch has one identity per repository, including concurrent writes. Retired branches keep their history. A registered prototype must have a nonblank name and cannot be a replica branch. Non-null names and descriptions must not be blank, even for direct database writes. The metadata migration replaces existing blank draft names and blank descriptions with `NULL` before adding the guard. Start pages have a separate 2,048-byte database limit; the API validates their local path safety. `start_page_set_at` records when someone changed the start page in Hub, including a clear. [`.prototype` imports](github-actions-builds.md#start-page-from-prototype) write the start page only while it is `NULL`, so a non-null start page with a `NULL` timestamp came from `.prototype`. Its migration marks existing non-null start pages as set at their last update time. Start pages cleared before that migration cannot be distinguished and continue to follow `.prototype`.

GitHub branch retirement saves the deleted head for continuity checks only when GitHub reported it and the identity had accepted it; otherwise the head stays `NULL` and a returning branch gets a separate identity. Branch presence observations carry the Prototype ID and revision captured before the GitHub request. Build preparation, observation acceptance, and explicit deletion take the same transaction-scoped lock for the repository branch before taking the repository row lock. Deletion holds the branch lock across GitHub's bounded requests and retirement, while permission locks are released before network work. A replacement history gets a separate Prototype with the recorded deletion time as its workflow cutoff, leaving all retained relationships on the retired identity. See [GitHub Actions Builds](github-actions-builds.md#automatic-prototype-registration) for recovery and conservative rejection rules.

One introduction belongs to each user and prototype. Preparing a normal detail response and recording its introduction occur in one transaction. A preparation failure rolls back the introduction; network delivery happens after commit and is not guaranteed.

A Build number is positive and unique within its prototype. A known commit SHA uses 40 or 64 lowercase hexadecimal characters and is also unique within its prototype. A prototype's current Build, if set, belongs to that prototype.

Builds retain the author's provider, issuer, and provider user ID independently of Hub user IDs. For a workflow Build, the author is the Git commit author. Those three identity values must be present together or absent together. Login, name, and avatar are snapshots and may be unavailable. When Build timestamps are present, they must match its state; older Builds may keep both timestamps unknown. A failure summary belongs only to a failed Build and is limited to 1,000 bytes.

Builds created before commit metadata was stored retain `NULL` for unknown values during the upgrade. A later detail API must represent missing values rather than inventing them. This migration does not import Rails records or map their integer IDs.

GitHub Build run completions record the latest processed attempt for each contributing run on a successful Build. Recovery uses these receipts to retry another selected workflow's screenshot pass without transferring dist ownership. New receipts do not backfill or change existing Builds, artifact records, or owning-run completion times.

Review threads bind one non-removed repository, one reviewable prototype, and one successful Build. The root and replies keep stable Hub user UUIDs plus presentation snapshots. Soft deletion records when the author deleted a message and, for new deletions, when its Undo ends (`undo_expires_at`). The source body stays until then. Only the author can read it during that window, and learning snapshots redact it and a deleted root's anchor text even after Undo. A deleted root with a deadline hides its whole thread from everyone but its author. After the deadline, cleanup sets the body to an empty string, which the body check allows only on deleted rows. Resolution events are immutable and uniquely ordered by their thread activity sequence, so resolve, reopen, and resolved-again transitions remain distinguishable for product reads and learning snapshots.

Improvement notes back up the Pick & polish requests an author saves in the canvas. Each note belongs to one prototype, one successful Build of that prototype and one author, and is unique by the extension's local ID for that author and prototype. The note keeps its anchor and conversation as JSON. The domain validates them, because the extension owns their shape. A revision replaces the saved one only in a serializable transaction that checks the previous revision. Deletion keeps a tombstone without the body or conversation.

Decision-model tables store repository settings, pinned input digests, runtime job and candidate references, promotion generations, Build evaluation references, and decimal usage or cost metadata. They do not store credentials, screenshots, tasksets, adapters, evaluation reports, or model weights. Database checks enforce training bounds, positive promotion generations, nonnegative usage and cost, and complete quantity/unit and amount/currency pairs.

For PostgreSQL learning stores, the latest decision-review snapshot keeps its content digest, snapshot ID, and capture time per repository. It contains no review text and is removed with its repository. SQLite keeps this checkpoint in its existing store directory; see [learning storage](learning-foundation.md).

Candidate rows also store the runtime's held-out baseline and candidate metrics, per-learning metric changes, and an optional administrator rejection. Rejection fields must be absent together or include a time and reason. Build evaluation rows keep typed page-level findings in their bounded summary rather than copying screenshot bytes.

Runtime copy rows keep content-free provider references and provenance selectors. Runtime deletion rows keep selectors, pending and failure counts, safe receipt metadata, and completion times. They never store evidence bodies, screenshots, labels, prompts, adapters, or model artifacts.

Automatic withdrawal reconciliation always creates its runtime deletion without a requesting membership, because the recorded withdrawal identity is unverified. Its requester and audit actor remain `NULL`; neither a member matched by login nor an unrelated administrator is substituted. See [training withdrawal](decision-model-control-plane.md#access). Interactive deletion still requires a live repository administrator.

PostgreSQL `CHECK` expressions accept `NULL` unless the expression explicitly rejects it. Write nullable-branch checks so every invalid `NULL` combination evaluates to false. Design indexes from the real equality, range, ordering, and partial predicates used by lock, restore, and lookup queries.

Validate schema changes on both a fresh database and an upgrade from the exact base. Migration tests should seed representative base records and prove required data, backfills, relationships, and constraints after deployment. Do not enumerate the complete migration, table, column, or index inventory. Split PostgreSQL enum additions from statements that use the new values when transactional enum visibility requires a committed boundary.

## Reordered migration history

In December 2026, 43 migration folders with future or duplicate timestamps were renamed without changing their order or SQL. Databases that applied them earlier record the old names in Prisma's `_prisma_migrations` ledger. Without a rename, `prisma migrate deploy` would treat the new names as pending and fail.

Before Prisma deploys migrations, `npm run setup` renames those ledger records in one transaction. It uses the setup lock connection, so the rename cannot commit after setup loses its lock or stops. The fixed list in `server/scripts/setup/rename-reordered-migrations/` gives each old name, new name, and expected checksum. It accepts the checksum of the SQL with either LF or CRLF line endings.

For each renamed folder, setup does one of the following:

- Renames the old record when it finished successfully, matches an expected checksum, and no applied or failed record uses the new name.
- Leaves the history unchanged when an applied record with an expected checksum already uses the new name.
- Stops when the old record failed, was rolled back, has another checksum, or appears more than once, or when the new name has a failed or changed record.

When setup stops, it logs the affected old migration names and states that nothing was renamed and no migrations were applied. Databases without a ledger and databases that already use the new names are unchanged. Do not add new migrations to this list; give new folders correct timestamps instead.

An older Hub release that runs setup after this rename sees the new names as unknown and the old names as pending. Rolling back across this change requires the inverse rename.

### Recover after a failed update

A database that ran an older setup with the renamed folders has a failed `20261201160000_github_scoping_activation` record. Prisma then reports P3018 or P3009, and setup stops on that record. Recover without resetting data, using the migration login from `DATABASE_URL`:

1. Stop Hub and its workers. Take a backup, or confirm that a recent one exists.
2. Confirm that the failed record's `logs` value reports that the `scoping_activated_at` column already exists. That error comes from the migration's first statement, so Prisma ran nothing else from the file. Prisma does not undo earlier statements when a later one fails, so a different error needs a manual check before step 3.
3. From `hub/`, run `npx prisma migrate resolve --rolled-back 20261201160000_github_scoping_activation` to mark the failed attempt as not applied.
4. Run `npm run setup` again. Setup renames the remaining old records, keeps both records for a migration that already ran under its new name, and deploys only later migrations.

If setup reports other migrations, check their old and new ledger records before marking anything rolled back. Restoring the pre-update backup is the alternative when the history cannot be verified.

### Reset a local development database

To discard a local development database's history instead, stop Hub and its workers, then point `DATABASE_URL` at a new database. You can also reset this one from `hub/` with `npx prisma migrate reset` followed by `echo 'DROP SCHEMA IF EXISTS bullmq CASCADE;' | npx prisma db execute --stdin`. `prisma migrate reset` deletes only Prisma's application schema, so dropping `bullmq` also removes queued jobs that would otherwise run against the reset data. Run `npm run setup` again afterwards.

## Deployment database roles

The Azure installation separates database provisioning, migrations, and normal data access:

| Principal                  | Access                                                                                                                                                                                                                                                                                                               |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Administrator              | One-time database and role provisioning; never passed to Hub or its setup job.                                                                                                                                                                                                                                       |
| `replica_migration`        | Can create schemas in this database and owns `public`, `bullmq`, and their migration-created objects. Runs setup, not the long-running app.                                                                                                                                                                          |
| `replica_runtime`          | Uses both schemas, reads/writes application and queue data, uses sequences and executes queue functions. Cannot create schemas, change permanent schema objects, create roles, truncate tables, or change migration ledgers. BullMQ requires read access to its ledger and temporary-table permission for bulk jobs. |
| `replica_learning_runtime` | Uses the separate learning schema for learning operations. It does not access Hub application or queue data.                                                                                                                                                                                                         |

`server/scripts/provision-database-access/` creates the three login roles and schema ownership on a fresh database. It requires administrator access over the private database network and separate passwords of at least 16 characters. Existing roles, public tables, or a pre-existing BullMQ schema cause failure and rollback rather than adopting unknown permissions. Use a reviewed ownership migration for existing installations.

When `DATABASE_RUNTIME_ROLE=replica_runtime`, setup runs `server/scripts/grant-runtime-database-access/` after Prisma and BullMQ setup. That script initializes the two queues' lazy ID sequences before granting data access, so runtime never needs permanent schema creation rights. It refreshes grants for newly migrated tables, sequences, and functions, excludes the Prisma ledger, and permits only reading BullMQ's ledger. Product additions that need other database capabilities must explicitly update and verify this contract.

Local development keeps its existing database user and leaves `DATABASE_RUNTIME_ROLE` unset. See the [learning package guide](../../packages/learning/README.md) for learning database privileges and the [Azure installation guide](../../infrastructure/README.md) for fresh and existing-install provisioning, secret references, release ordering, and recovery.

The [database-enabled test projects](testing-and-operations.md#parallel-database-tests) use separate databases for every project, worker, and test run. Setup deploys the committed migrations and clears records before each case. Tests do not use the development database for records.
