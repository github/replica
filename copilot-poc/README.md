```text
██████╗ ███████╗██████╗ ██╗     ██╗ ██████╗ █████╗ 
██╔══██╗██╔════╝██╔══██╗██║     ██║██╔════╝██╔══██╗
██████╔╝█████╗  ██████╔╝██║     ██║██║     ███████║
██╔══██╗██╔══╝  ██╔═══╝ ██║     ██║██║     ██╔══██║
██║  ██║███████╗██║     ███████╗██║╚██████╗██║  ██║
╚═╝  ╚═╝╚══════╝╚═╝     ╚══════╝╚═╝ ╚═════╝╚═╝  ╚═╝
        ╳   A G E N T S   A N D   H U M A N S

     [o_o]  <~~~ brief ~~~ plan ~~~ screen ~~~ PR ~~~>  (^_^)
     agent                                              human

  ░░░▒▒▒▓▓▓███  collaborate to turn an idea into an  ███▓▓▓▒▒▒░░░
  ░░░▒▒▒▓▓▓███        interactive prototype          ███▓▓▓▒▒▒░░░
```

# Replica · Copilot proof of concept

GitHub Copilot as a prototyping partner, in the browser. Each person signs in with GitHub and Copilot works on
**their own Copilot seat**. You describe an idea, Copilot checks the brief through your team's lenses, builds a first
screen from a low-fidelity template, and opens a pull request when you ask it to. People and agents (Claude Code,
Codex, Kiro, any MCP client) work in the same conversations.

**Live:** https://replica.agentsandhumans.ai/copilot/

Replica is an open-source project from a GitHub team. This proof of concept is powered by GitHub Copilot and
enhanced by Agents and Humans. It is not an official GitHub product.

---

## What you can do

Full guide to every capability: **[Replica Copilot documentation](https://network101.github.io/replica/copilot/)** (source in [`docs-site/`](docs-site/), published with `scripts/publish-docs.sh`).

| Area | What it does |
| --- | --- |
| **Sign in** | GitHub sign-in that asks for **no repository access**. Copilot runs on your own seat, 20 asks an hour. |
| **Copilot connection** | A cloud agent (works on a branch, preview here) or a local agent (the Copilot app on your machine). |
| **Templates** | 12 low-fidelity starting layouts (dashboard, issue tracker, board, settings, docs and more), so there's never a blank canvas. Pastel accents: lavender for actions, mint for data, peach for people. |
| **Lenses** | Product, Engineering, Design and Content. Each lens has an editable file (`product.md`, `engineering.md`, `design.md`, `content.md`) in **Customize**; ticked lenses shape every brief. |
| **The + menu** | Attach files or a folder, pick repository files (`@`), issues (`#`) or past sessions (`&`), and start a document, spreadsheet, deck or Markdown file. |
| **Documents and PRDs** | Upload a `.md` or `.txt` document or write a PRD from a nine-section template. **Draft with Copilot** fills empty sections from your notes; **Ask Copilot** rewrites one. Saved as project files; **Prototype this** starts a prototype from the PRD. |
| **Build it** | Once the scope is clear, Copilot designs the first screen with Primer layouts. The newest step always stays in view above the message box. |
| **Create PR** | An explicit click opens a pull request through the Replica GitHub App: the brief, Copilot's plan, the screen and the PRD. Off until the app is configured (see below). |
| **Changes** | Once a conversation has a pull request, the Changes tab shows its real diff, read from GitHub through the same app: one revision per commit, with author and short SHA, and a link to the pull request. Until then it shows an illustrative diff labelled **sample diff**. |
| **Pick & polish** | Point at anything in the preview and leave a note; Copilot fixes the notes in one pass. |
| **Share** | A view-only canvas link, an invite issue that @-mentions developers, and a link to manage repository access. Only links that work for the chosen repository are shown. |
| **Agent access (MCP)** | Settings > Agent access. Personal tokens and setup for Claude Code, Codex, Kiro or any MCP client. |

### Agent access (MCP)

Server: `https://replica.agentsandhumans.ai/copilot/mcp` (Streamable HTTP, bearer token).

```sh
# Claude Code
export REPLICA_TOKEN=<your token>
claude mcp add --transport http replica-copilot https://replica.agentsandhumans.ai/copilot/mcp \
  --header "Authorization: Bearer ${REPLICA_TOKEN}"
```

```toml
# Codex: ~/.codex/config.toml
[mcp_servers.replica-copilot]
url = "https://replica.agentsandhumans.ai/copilot/mcp"
bearer_token_env_var = "REPLICA_TOKEN"
```

| Tool | What it does |
| --- | --- |
| `start_prototype` | Start a prototype from a brief, a template and lenses; returns Copilot's plan and questions. |
| `reply` | Answer Copilot's questions, or keep the conversation going. |
| `build_screen` | Copilot designs the first screen; returns a view-only preview link. |
| `list_sessions` · `get_session` | Read your prototype conversations, plans and screens. |
| `list_templates` | The low-fidelity starting layouts. |
| `get_lens_files` · `update_lens_file` | Read and edit the four lens files. |

Messages an agent sends appear in the conversation as "via *token name* (MCP)".

---

## How it works

```text
  browser ──► Worker  (route: replica.agentsandhumans.ai/copilot*)
               │  GitHub sign-in · signed session cookie · same-origin checks · /mcp
               ▼
             CopilotSeat  (Durable Object, one per person)
               │  encrypted GitHub token · conversations · documents · lens files
               │  agent tokens · 20 asks an hour
               ▼
             Container  (container/server.mjs, @github/copilot-sdk)
                  brief check · first screen · PRD drafts · streaming chat
                  no tools, no repository access

  Create PR ──► Replica GitHub App ──► one repository, one short-lived token
  Changes   ◄── Replica GitHub App ◄── the same, read-only
```

| Path | What's there |
| --- | --- |
| `src/index.ts` | Worker routes, sign-in, the `CopilotSeat` Durable Object |
| `src/mcp.ts` | The MCP server |
| `src/github-app.ts` | Create PR, and the read-only Changes reader, through the GitHub App |
| `container/server.mjs` | Copilot SDK runtime: brief, screen, PRD and chat jobs |
| `public/` | The app: `app.js`, `changes.js` (diff rows, GitHub files to revisions), `templates.js` + `template-data.js`, `prd-template.js`, `preview/` |
| `tests/*.test.mjs` | Unit tests, `npm test` (no network: GitHub is a fake) |
| `PRODUCT.md` | Product context and design principles |
| `docs/intro-video-script.md` | Script for the intro video |

## Prototype integrity

A built prototype never reverts to the template. The rules, and why: [docs/prototype-integrity.md](docs/prototype-integrity.md).
Check them with `node tests/prototype-integrity.mjs` against local dev.

## Security model

- **Sign-in asks for no repository scope.** The GitHub token is sealed with AES-GCM in the person's own Durable Object.
- **Sessions are bound to the permanent GitHub id**, not just the login. If an account's owner can't be confirmed,
  sign-in is **held**; nothing is ever cleared automatically.
- **Agent tokens** are stored only as SHA-256 hashes, at most five, last 90 days, are bound to the account that made
  them, and work only while that person's sign-in is current.
- **Create PR** runs only after an explicit click, only on a repository you can push to yourself (checked with your
  own sign-in), only where the app is installed, with a token scoped to that one repository for about an hour.
- **Changes** reads only what Replica wrote for that conversation: its pull request, or the `copilot/…` branch the
  worker names for it (never a branch or path from the browser). It needs the same push access as Create PR, uses a
  token limited to that repository with **Contents: read** and **Pull requests: read**, and stores nothing.
- Every write checks the request origin. User text in pull requests can't @-mention anyone.

## Run locally (needs Docker)

```sh
cp .dev.vars.example .dev.vars   # fill SESSION_SECRET and TOKEN_KEY with `openssl rand -base64 32`, ALLOWED_LOGINS with your login
printf 'DEV_GITHUB_TOKEN=%s\n' "$(gh auth token)" > /tmp/devtoken.env && chmod 600 /tmp/devtoken.env
npx wrangler dev --port 8799 --env-file .dev.vars --env-file /tmp/devtoken.env
rm /tmp/devtoken.env             # after the server is up
```

Open http://127.0.0.1:8799 and choose **Local sign-in (dev)**. That route works only on localhost with `DEV_LOGIN=true`.

## Deploy

```sh
SHA=$(git rev-parse HEAD)
npx wrangler deploy --containers-rollout immediate --tag "${SHA:0:12}" --message "git $SHA"
```

- Each person's Durable Object only picks up new code when the **container image** rolls out. When `CopilotSeat`
  methods change but the image doesn't, bump `seat-api-revision` in `container/Dockerfile`.
- `wrangler deployments list` shows which commit is live.
- Containers need the Workers Paid plan.

| Setting | Kind | Notes |
| --- | --- | --- |
| `GITHUB_CLIENT_ID`, `ALLOWED_LOGINS`, `FEEDBACK_READERS` | vars | `ALLOWED_LOGINS="*"` opens sign-in to anyone with Copilot |
| `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`, `TOKEN_KEY` | secrets | `pbpaste \| npx wrangler secret put NAME` |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG` | vars | Create PR is on only when these and the key are set |
| `GITHUB_APP_PRIVATE_KEY` | secret | PKCS#8 PEM (`openssl pkcs8 -topk8 -nocrypt`) |
| `ADMIN_TOKEN` | secret | Owner-only `/admin/audit`, `/admin/backup`, `/admin/adopt`; unset means off |

The GitHub App needs only **Contents: read and write**, **Pull requests: read and write** and **Metadata: read**,
with no webhooks. The Changes tab reads with those permissions and needs nothing more.

---

```text
  people bring the judgment · agents bring the hands · Copilot brings the seat
```
