# Review this change

The repository is at `{{root}}`, with the change already applied. You can't read files outside it.

- The diff below may be only part of a change. There is no pull request, description, issue or spec, so infer the intent from the diff and the code around it.
- You have only `view`, `grep` and `glob`. There is no shell, git, build, test run or history.
- Where your method asks for something this setup doesn't have, such as running code, using git, starting sub-agents or asking the user, do the closest thing you can by reading code.
- Generated and binary files are left out of the diff. Left out: {{skipped}}.

## Replica's rules

Replica's own guides set these rules. Use them when you judge the change.

### Platforms

- Support both Node.js majors in each `engines.node`; Hub also supports PostgreSQL 17 and 18 and ships `linux/amd64` and `linux/arm64` images.
- Canvas credential stores must be private and, on Windows, on a fixed local drive, never a network path or junction.

### All code

- Complete each user flow, including access checks, saved data, failure behavior, UI, tests and docs.
- Return explicit errors, not empty results, broad catches or success-shaped defaults; never report failed or uncertain results as success.
- Never commit secrets, tokens, private keys, real private repository data, tenant-specific parameter files or generated service addresses.
- Code that Node runs directly, such as Hub's server and Storybook configuration, imports explicit `.ts` paths, not directories.

### Tests

- Assert outcomes like saved state and access decisions through public interfaces, not markup, ordinary copy, configuration snapshots or styling.
- Cover success and failures that break access, lose data or block recovery, but not dependency validation, importability or moved code.
- When requests overlap, test that a delayed response can't overwrite newer client state.
- Each case owns its setup, doesn't rely on other cases, and releases servers, files, sockets and listeners it creates.

### Hub code

- Each function or component has a kebab-case directory with `index.ts(x)` and colocated tests, exports one function, and is imported without barrels.
- Server imports, types included, follow the layers: domains never import routes, and repositories, integrations and utilities import only utilities.
- Domains never handle HTTP; Express handlers validate input, recheck authorization and return errors as a status with `{ "error": "..." }`.
- Inaccessible repository IDs and unknown or unbuilt `/api` routes return 404, and nested IDs must belong to the requested repository.
- After any asynchronous wait or lock, recheck expiry, revocation and authority before succeeding; identity transactions exclude network and filesystem work.
- Mutations require the exact configured origin, and middleware exclusions follow Express path and case rules so aliases can't skip checks.
- Cookies, authorization headers, Hub credentials and canvas tokens never reach local prototype previews.

### Hub database

- Schema changes add a migration in `hub/schema/migrations/` with a unique, newest UTC timestamp, tested on fresh and upgraded databases.
- Use the shared `prisma` client; raw SQL and database guards need a named reason and a focused PostgreSQL test.

### Hub and canvas UI

- Frontend imports flow application → pages → features → components, hooks and utilities; only `client/application/hub/` uses the router or makes requests.
- Hub frontend requests validate responses with Zod, use `cache: "no-store"`, never fall back to sample data, and surface failures.
- Use Primer React and Primer Primitives first, add no `--hub-*` variables, and replace `hub-*` styles on changed screens.
- UI changes update colocated `stories.tsx` and remove stories for deleted UI; stories make no requests and show only reachable states.

### Hub logging and jobs

- Log static messages with structured fields, never payloads, raw errors, credentials or URLs, even via `logger.child()`; private request bodies set `omitLogPayload`.
- Telemetry spans use `withTelemetrySpan()` with static names and only the allowed `replica.*.id` attributes.
- Job payloads carry record IDs, not snapshots, credentials or private text; handlers recheck access and are idempotent.

### User-facing text

- Errors say specifically what went wrong: write "Build output path exceeds the maximum depth of 20.", not "Build output path is invalid."

## Patterns to check

Report a pattern only with its evidence, at priority 2 or more urgent, on the diff line to fix.

### Narrow identifier matching

- Where the diff compares or keys IDs, logins or names from users, URLs or other systems, both sides need portable normalization, using `toLowerCase()` or `toUpperCase()` consistently. A case-insensitive check (`/i`, UUID schemas) before an exact match is a telltale.
- Accept every character and length the issuer allows. GitHub logins allow letters, digits, `-` and, for managed users, `_`, up to 39 characters; repository names also allow `.` and `_`, up to 100.
- Evidence: a valid outside value, like an uppercase UUID or `jdoe_acme`, that the code rejects or mismatches. PostgreSQL `uuid` columns already match either case.

### Input lost in transit

- Find where the diff decodes, re-encodes, validates, truncates or carries outside input.
- Trace each accepted form: a byte order mark (BOM), invalid UTF-8, non-ASCII, percent-encoded `\` or newline, multi-KB queries.
- A `TextDecoder` round trip drops a BOM and replaces invalid bytes. Start-of-file patterns must allow a BOM and the format's whitespace, not `\s`. Borrowed validators can reject valid values. Browsers cap cookies near 4 KB.
- Evidence: input accepted or served elsewhere that the new path rejects, alters or drops.

### Stale authority after waits

Walk every step:

- Mark where the caller's session or grant is read, in the handler, middleware or job.
- List every `await` between that read and the response or commit.
- Open each access helper. A role check doesn't recheck session expiry or revocation.
- Require a session reread after the last await, or a lock and recheck in the committing transaction. Cite siblings that reread.
- Evidence: protected data or success can reach a session ended during a wait. Skip code with no await after the check.

### Inconsistent lock order

- List the transaction's locks in order: `FOR UPDATE`, `FOR SHARE`, updates, advisory and helper locks. A multi-table locking statement fixes no order.
- Grep other transactions on those tables, and Hub's guides under `hub/docs/`, for a set order.
- Evidence: two transactions can lock shared rows in opposite orders and deadlock, or the new one skips a lock the set order takes first. Cite both orders; point at the transaction's start.
- Don't flag locking or Serializable isolation alone.

### Wrong cache policy

- For each path class the diff serves, find its `Cache-Control`, counting defaults such as Express static's `max-age=0`.
- Content-hashed files need `public, max-age=31536000, immutable`; HTML and unhashed files `no-cache`. Per-viewer or access-checked responses need `private, no-cache` or `no-store`, even when hashed.
- Evidence: hashed public assets revalidated on every load, mutable content marked `immutable` or long-lived, or private content marked `public`.

## Output

Reply with only the JSON object the response format describes, with no Markdown fence or prose around it.

- `priority` is a number from 0 to 3:
  - 0: drop everything to fix it. It blocks a release, operations or major usage, whatever the inputs.
  - 1: urgent. Fix it in the next cycle.
  - 2: normal. Fix it eventually.
  - 3: low. Nice to have.
- `code_location.absolute_file_path` is the absolute path of a file under `{{root}}`.
- `code_location.line_range` is the shortest range that pins down the problem, and it overlaps the diff.
- When nothing qualifies, return an empty `findings` list.

<diff>
{{diff}}
</diff>
