# Hub coding conventions

Follow the [shared coding conventions](../../docs/coding-conventions.md) and the [code architecture conventions](backend-architecture.md) for repositories, integrations, utilities, and domains.

Follow the [database conventions](database.md#schema-conventions) for Prisma model sections, file names, UUID keys, timestamps, and database mappings.

## TypeScript

- Use TypeScript for new application code and tests.
- Put each standalone function or component in a kebab-case directory with `index.ts` or `index.tsx`, colocated tests, types, and styles.
- Export at most one function per file and import exact directories rather than sibling-export barrels.
- Keep `index.ts` and `index.tsx` focused on their function:
  - Put constants and schemas used only by that function in `constants.ts` beside it, and its types in `types.ts`.
  - Keep values and types that depend on the function's arguments or type parameters inside the function.
  - Put constants shared across a domain in that domain's `constants.ts`, such as `server/domains/analytics/constants.ts`.
  - Put schemas shared by several functions in `schemas.ts` in their utility or domain directory, such as `client/utils/review-comment/schemas.ts`.
  - Do not create a function directory only to hold shared constants or schemas.
- Group package, alias, and relative imports separately.
- Omit `/index.ts` and `/index.tsx` from imports in frontend code and Vitest tests. Keep explicit `.ts` file paths in server runtime and Node-loaded tooling, including Storybook configuration. Native Node does not resolve directory imports; the server compiler rewrites its paths for production.
- Keep HTTP parsing and responses outside domains. Validate input and return explicit errors when introducing real API behavior.

React Router Framework entry modules under `application/hub/` are the exception to the one-function export rule. The framework discovers these exports together:

- The default route component.
- Named loaders and actions.
- Metadata, layout, and error boundary exports.

Keep reusable request functions and view-model adapters in their own function directories.

Route loaders, actions, and their URL or form readers can throw a `Response` to select React Router's status-aware error feedback. The lint exception is limited to those entry points; ordinary request and application errors remain `Error` instances.

### Targeted lint checks

Keep the recommended type-checked ESLint rules and these precise bug checks:

- Require strict equality, except `== null` and `!= null` for checking both null and undefined.
- Reject misused spreads in production TypeScript, including the prototype extension. Tests,
  fixtures, test support, and declarations are excluded from this additional check. Normalize
  `HeadersInit` with `Headers` rather than object-spreading it. Intentional Unicode code-point
  iteration may use a line-specific exception explaining the contract it preserves.
- Await returned promises where a local error handler must receive their rejection
  (`return-await: error-handling-correctness-only`).
- Type Promise rejection callback arguments as `unknown` and narrow them before reading properties
  (`use-unknown-in-catch-callback-variable`). JavaScript promises can reject with non-Error values.

## Input from users and other systems

Hub receives IDs, names, and text from users, URLs, GitHub, and other systems. Code that compares, checks, decodes, or stores these values must accept every form their source allows, unless a guide says to reject that form:

- UUIDs, GitHub usernames, and GitHub repository names mean the same thing in upper or lower case. Convert both sides with the same `toLowerCase()` or `toUpperCase()` call before comparing them or using them as keys. Watch for a check that ignores case, such as an `/i` pattern or a UUID schema, followed by an exact comparison. Values that differ only in case pass the check but then don't match. PostgreSQL `uuid` columns already match either case.
- Names of local checkouts can mean different things in upper and lower case. On Linux, `Demo` and `demo` can be two different folders. Hub saves each local checkout under its full path, so `Demo` and `demo` get separate records.
- Check GitHub usernames with `githubLoginPattern`. A username has up to 39 letters, digits, and `-`. Usernames of managed user accounts, such as `jdoe_acme`, can also contain `_`. GitHub App bots have logins that end in `[bot]`, such as `github-actions[bot]`. Where Hub accepts bot logins, as it does for Build authors, remove the `[bot]` ending before the pattern check and keep using the full login. GitHub repository names have up to 100 letters, digits, `-`, `.`, and `_`.
- Before reusing a validator written for another kind of value, check that it accepts every valid value of the new kind.
- When Hub passes along content it didn't create, such as a prototype's web pages, change only the bytes you mean to change. Decoding bytes with `TextDecoder` and encoding them again removes a leading byte order mark (BOM), an invisible marker at the start of some files. It also replaces bytes that aren't valid UTF-8. So `server/domains/build-preview/inject-preview-bridge/` reads each byte as one character to find where its script goes, then copies the original bytes on each side of the script.
- A pattern that matches the start of a file must follow the rules of that file's format. A PNG file must start with its 8-byte signature, with nothing before it. An HTML file can start with a BOM. HTML whitespace is only space, tab, line feed, carriage return, and form feed. Don't use `\s`, which also matches Unicode spaces that the format treats as content.
- Browsers drop cookies larger than about 4 KB. When code saves a value from a user or another system in a cookie, limit its length and decide what happens to longer input, as Hub does for [the page to return to after sign-in](authentication.md#http-boundary).
- Check what new code does with each form that Hub accepts or serves elsewhere, such as non-ASCII text, `%5C` (a backslash) or `%0A` (a newline) in a URL, and a query string several KB long. New code must not reject, change, or drop these forms unless a guide gives a reason.

## Frontend layers

Application code imports Pages, Pages import Features, and Features import Components, hooks, and utilities. Imports must not point back up these layers. Keep presentation props typed and independent of a backend framework.

Preserve the existing `client/{application,pages,features,components,hooks,utils}/` layout. Keep page orchestration in application code rather than hiding requests or authorization inside presentation.

## Interface

- Use Primer React components and Primer Primitives tokens first, as decided in [ADR 0004](../../docs/adr/0004-primer-react-and-primitives.md). Styles use Primer Primitives CSS variables directly, such as `--fgColor-muted` and `--base-size-8`.
- Run `npm run lint:css` from the repository root to report Primer stylelint issues in Hub CSS. It does not fail CI while existing issues remain. Do not run it with `--fix` across files: Primer autofix rounds values without a token, such as `13px`, to the nearest token and changes the rendered UI. The same root config lets the Primer MCP `lint_css` tool load Primer rules.
- `client/tokens/base.css` keeps `--hub-*` variables only for Hub layout geometry and stacking layers that Primer does not define, such as the repository sidebar width. Do not add `--hub-*` aliases for colors, spacing, radii, shadows, or type.
- When changing a screen, replace any `hub-*` components it uses that have direct Primer equivalents.
- Build a focused, accessible Hub-owned control only when Primer React has no suitable component or composition.
- Use Primer `Card` for card surfaces. Keep secondary controls, such as Revoke or an author link, separate from a full-card link.
- Hub Settings section pages use `SettingsHeading` for the title, divider, and optional description. Standalone approval and confirmation screens keep their own headers.
- Hub and canvas use Primer's medium body text size by default (14 px at the default browser text size), including dialog bodies. Leave the root font size alone so text scales with browser preferences.
- Put necessary canvas layout styles in CSS Modules. Preserve domain-specific geometry and behavior when no stock component provides them.
- Stories and tests must use states reachable through the runtime contract rather than inventing presentation-only states.
- Keep `HubThemeProvider` around Hub application and Storybook content. Use `CanvasThemeProvider` for canvas base styles, scoped tokens and portals. Keep Hub-only base styles, such as `client/tokens/base.css`, out of the canvas entry.
- Use Storybook as the presentation workbench and add or update colocated stories for meaningful visual changes.
- Keep fixtures isolated from APIs and saved data. Preserve the canonical synthetic personas in the TypeScript fixture modules.
- Use mobile-first layouts, container queries when size depends on a component, and `rem` or `em` for type and related spacing.
- Leave blank lines between cohesive JSX and CSS groups. Follow the browser's system light or dark preference.

## Tests

Keep tests beside their TypeScript code. Use `describe("functionName()")` and plain-English cases. Keep fixtures and mutable state inside each case; use the global Vitest setup and configuration for shared environment cleanup and automatic mock resets.

Follow the [test lifecycle](testing-and-operations.md#clean-test-cases): arrange each case's records, act, and assert. Use `.db.test.ts` or `.db.test.tsx` to opt into database access in Node.js or jsdom. Do not add local cleanup hooks for state already reset globally.
