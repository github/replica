# Code architecture conventions

Organize backend functions into routes, repositories, integrations, utilities, and domains. Each layer has a clear job and rules for which other layers it may use.

| Layer        | Responsibility                                                                                                  | Directory example                        |
| ------------ | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Routes       | Parse HTTP requests, call backend functions, and send responses. Directories follow URL paths and HTTP methods. | `routes/api/health/get/index.ts`         |
| Repositories | Functions that interact with the database. Each repository directory represents one RESTful resource.           | `repositories/user/get-user/index.ts`    |
| Integrations | Functions that interact with an API or SDK. Each integration directory represents one API or SDK service.       | `integrations/github/get-user/index.ts`  |
| Utilities    | General functions reusable elsewhere in the codebase.                                                           | `utils/format-timestamp/index.ts`        |
| Domains      | Business logic functions that may compose repositories, integrations, and utilities.                            | `domains/user/get-user-profile/index.ts` |

## Import boundaries

```mermaid
flowchart LR
  Routes --> Domains
  Routes --> Repositories
  Routes --> Integrations
  Routes --> Utilities
  Domains --> Repositories
  Domains --> Integrations
  Domains --> Utilities
  Repositories --> Utilities
  Integrations --> Utilities
```

Routes may import domains, repositories, integrations, and utilities. Repositories and integrations may import only utilities from elsewhere in the backend. Utilities may import only other utilities. Domains may import any of these backend layers, including other domains, but not routes. Each layer may also use built-in libraries and npm packages.

These rules apply to imported types as well as functions. A repository must not call another repository or an integration. An integration must not call a repository. Keep business decisions in domains rather than moving them into utilities to get around these rules.

SDK- and framework-specific behavior belongs in its integration, including error classification and runtime adapters. Audit the complete diff for layer placement rather than checking only newly created directories.

## Directory structure

Put each function in a directory named with lowercase words and hyphens, such as `get-user`. Keep `index.ts`, its tests, and its types together. Group repository functions by resource and integration functions by API or SDK service, as shown above. Import from each function's directory, not from a shared file that re-exports its neighbors.

Export route handlers by HTTP method, such as `get()`, and alias them to descriptive `handle*` names in `routes/index.ts`. Its `routes()` function registers endpoints; `createApp()` installs shared middleware and error handling. Express-specific helpers belong in `integrations/express`, not utilities.

Add directories when their functions are needed. Do not add empty implementations just to fill out the structure.

Operational entry points belong under `server/scripts/`. They may compose backend functions and run deployment tools, but routes and domains must not import them. Setup runs separately from the API and workers.

Runtime composition belongs at the narrowest layer allowed to assemble its dependencies. Use a dynamic import only when it preserves a demonstrated lazy-load or optional-dependency boundary, and cover that boundary with a focused test. Avoid pass-through factory chains and unclassified root composition helpers.

Disabled optional features must not initialize their integrations. Reject partial configuration explicitly. When startup reconciles several configured integrations with durable state, commit the reconciliation atomically; removing an integration must also remove retained behavior or authority that depends on it.

Server imports must resolve through native Node.js, the TypeScript compiler, production output, and tests. Add an alias only with one end-to-end resolution contract for all four; otherwise follow the explicit relative ESM convention in [Hub coding conventions](coding-conventions.md#typescript).

Middleware exclusions must match Express path and case semantics so aliases cannot move parsing ahead of origin, size, rate-limit, or other security checks.

## Database access

The [shared Prisma client](database.md#shared-client) lives in `server/integrations/prisma/index.ts`. Domains may pass it to repositories for database queries without letting repositories import integrations. Keep model definitions, naming, and migrations consistent with the [database conventions](database.md#schema-conventions).

## Identity transactions

The identity kernel keeps database access in focused repositories for users, external identities, authentication provider revisions, and security audits. Its domain operations accept transaction-scoped repository functions rather than a mutable store or a global lock.

Keep network, provider, and filesystem work outside the transaction. Provider validation returns canonical public configuration, and the kernel computes and stores only its digest. A transaction may change one identity or authentication-provider aggregate and write its success audit.

After an asynchronous wait or lock acquisition, reread expiry, revocation, and current authority before returning success. Locking serializes database writes but does not order evidence produced outside the transaction. Externally issued authority evidence must carry a durable monotonic ordering marker, including removal evidence, so a delayed callback cannot restore older authority.

The identity kernel owns one fixed bounded retry count and backoff for expected serialization and aggregate-creation conflicts around the complete transaction. Consumers cannot configure or disable this policy. Do not retry invariant or foreign-key failures. Write a database denial or failure audit only after the rejected state transaction has rolled back and the operation has reached its terminal result. When accepted provider evidence must revoke authority but leaves admission denied, commit the revocation, its success audits, session termination, and the admission-denied audit together; this is a successful authority transition with no admitted session. Write a typed provider-validation failure audit after external validation rejects and before returning the safe kernel error.

## When access ends

Once a session or access grant ends, no request or job that relies on it may succeed. This includes work that started before it ended and was still waiting for the database or another service. Work that changes data succeeds when Hub saves the changes. Work that only reads succeeds when Hub finishes preparing its response. Hub may still send the response for work that succeeded before the session or access grant ended. This policy applies to every route, middleware, and job that acts on a session or access grant. A guide must document any exception.

## Database lock order

If two transactions take the same locks in opposite orders, each can end up waiting for a lock the other holds. This is a deadlock. PostgreSQL detects it and stops one of the transactions with an error. Before adding or changing a transaction:

- List its locks in the order it takes them. Include rows it reads with `FOR UPDATE` or `FOR SHARE`, rows it updates, advisory locks taken with functions such as `pg_advisory_lock()`, and locks taken inside helper functions. When one statement locks rows in several tables, don't assume which table it locks first.
- Compare that order with other transactions that lock the same tables. Also compare it with the orders Hub's guides give, such as those for [repository management](authentication.md#github-repository-access) and [browser sessions](authentication.md#browser-session). Use the order the guides give. When they give none, use the order the other transactions use.
- When a guide gives the lock order for a kind of transaction, take every lock it requires, in that order. A guide can require some locks only in some cases, and can let some work skip a lock on purpose. For example, Hub changes the global revocation row to end every session at once. A transaction that must lock that row but skips it can keep acting for a session that ended while it ran.
- Taking locks isn't a lock order problem by itself, and neither is setting a transaction's `isolationLevel` to `Serializable`. That setting makes PostgreSQL stop a transaction with an error when overlapping transactions might not give the same result as running one at a time. It doesn't choose an order for locks, so `Serializable` transactions that take locks in opposite orders can still deadlock.

## Response caching

The `Cache-Control` header on each response tells browsers and shared caches, such as proxies, whether they can keep a copy and for how long. A wrong value can make browsers download unchanged files again, show old content, or let shared caches store private responses. Check the header for each kind of path that a route or static file handler serves. Include headers that a framework sends by default. For example, `express.static()` sends `public, max-age=0` unless the code sets another value.

- Public files whose names include a hash of their content use `public, max-age=31536000, immutable`. Browsers can keep them for a year without asking the server again.
- Responses for public HTML pages, and for other public files whose names don't include a hash, must tell browsers to check with the server on each request, for example with `no-cache`. `no-cache` lets a browser keep a copy, but the browser must ask the server whether the copy is current before using it.
- The private reader's [review bridge script](build-previews.md#inline-review), `/__replica/bridge/v3.js`, has no hash in its name, but browsers don't need to check with the server each time they load it. The script is the same for every viewer and contains no Hub credentials. The reader sends it with `private, max-age=300`, so browsers can reuse it for five minutes.
- Responses that depend on who is viewing, or that Hub sends only after an access check, use `private, no-cache` or `no-store`. Use these even when the file name includes a hash, so Hub checks access on every request. `private` stops shared caches from storing the response, and `no-store` stops every cache from storing it.
- Never mark content that can change as `immutable` or let caches keep it for a long time. Never mark private content `public`.
