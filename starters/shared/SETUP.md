# Setup and troubleshooting

## Line endings

New prototypes include a `.gitattributes` file with `* text=auto eol=lf` and an `.editorconfig` file with `end_of_line = lf`. Git then stores and checks out text files with LF on every operating system, and editors that read `.editorconfig` save LF, so files match across machines and Git does not repeat line-ending warnings for files it reads.

Repositories created earlier, or adapted from another app, may not have this policy. When setting up or updating such a repository:

1. Check the repository root for a `.gitattributes` file with a `text` or `eol` rule and an `.editorconfig` file with `end_of_line`. Keep any existing rule and report it instead of replacing it.
2. If either rule is missing, propose adding only the missing rule from the files above. Explain that this changes how Git stores line endings and is recorded as its own commit. Continue only with the user's explicit approval.
3. With approval and no uncommitted changes, add the approved rules to the root `.gitattributes` (`* text=auto eol=lf`) or `.editorconfig` (`root = true`, then `end_of_line = lf` under `[*]`). Stage the changed files, for example with `git add -- .gitattributes .editorconfig`, then run `git add --renormalize .`. Review `git diff --cached` and `git status`, and commit only those changes, for example as `chore: normalize line endings`.

The commit normalizes what Git stores but does not rewrite files in existing working copies, which may keep their previous line endings until those files change. If an immediately normalized working copy is needed, make a fresh checkout, such as a new clone, after the policy is committed.

Never add the policy automatically or as part of another change, and do not change user or global Git configuration such as `core.autocrlf`.

## Canvas commenting

Session setup installs or enables the Replica plugin. See
[Connect the Replica canvas](REPLICA.md#connect-the-replica-canvas) for setup and
missing-canvas recovery, including the separate plugin and extension switches.
Start the prototype with its actual command and open the printed URL in the
installed Replica canvas.

For CLI plugins or manually copied extensions, follow the plugin's [update instructions](https://github.com/github/replica/blob/main/.github/extensions/replica-prototype/README.md#update-or-switch-source). Keep one active provider and preserve credential/artifact directories and existing value files.

Each preview gets a separate loopback proxy that injects the bundled bridge. Reopening a panel reuses its proxy; closing it stops only that proxy, not the prototype server. **Open in browser** opens a token-protected local wrapper URL, not the prototype URL. The wrapper shows the current preview through the same proxy, with **Options** expanded by default. Keep the Replica canvas open while using the wrapper: closing it or restarting the extension stops the wrapper, and choosing another server invalidates its target. The wrapper URL is a local access link, not a shareable or published prototype.

### Check the connection

1. Verify the actual server URL responds with the intended prototype. Do not guess a port or start a duplicate server.
2. Reconnect that URL in the Replica canvas. Reopen the panel after updating the plugin.
3. Check proxy requests and console errors. `/__replica/canvas/loader.js` and `/__replica/canvas/runtime.js` belong to the proxy origin, not a privileged canvas endpoint.
4. Confirm the current version-1 handshake from the expected iframe origin. HTTP success alone does not prove readiness.

Only unauthenticated loopback previews are supported. Cookies and authorization are not forwarded; authentication responses fail explicitly. CSP and framing policies remain authoritative. HTTPS certificate checks stay enabled. Do not remove protections to establish a connection.

The proxy has a different origin and does not copy original-server localStorage. Hardcoded upstream assets, custom HMR ports or origin-dependent CORS may need app-specific support. Report the specific policy or origin limitation.

**Fix with Copilot** requests scoped diagnosis. Repairs and repository commands need separate approval. **Dismiss** leaves the preview usable. Neither action commits, pushes or publishes. Hub authorization and a matching imported Build remain required for review actions.

### Options

Put versioned definitions in `public/controls.replica.json` or the build tool's equivalent static-assets directory. Each option binds an existing native field/button, CSS property, app-owned query/hash setting or optional exposed app API. See [Prototype options](REPLICA.md#prototype-controls) and the [authoring reference](.agents/skills/prototype-controls/references/authoring.md). The AI accepts both "options" and "controls".

Reload the preview page after editing definitions. Missing definitions mean no options; invalid definitions show a local error without breaking the app and reject publication when present in the retained Build. Missing or stale targets disable only the affected option. The ordinary app remains usable without Replica.

Canvas and Hub save ordinary overrides in the prototype URL as `rc.<scope>.<controlId>`, never in private capability URLs or value files. Reset restores defaults and removes overrides, including inactive sets. Existing private files stay untouched and are not restored.
