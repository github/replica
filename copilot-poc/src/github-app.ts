// Create PR through a GitHub App. The app is installed per repository by the people who own it, holds only
// Contents (write), Pull requests (write) and Metadata (read), and gets a short-lived token scoped to the one
// repository for each pull request. Sign-in itself still asks for no repository access.

export interface AppConfig { appId: string; privateKey: string; slug: string }
export interface PrFile { path: string; content: string }
export type PrResult =
  | { ok: true; url: string; number: number; reused: boolean }
  | { ok: false; error: "not-installed" | "no-repo" | "github"; detail?: string; install?: string }

const API = "https://api.github.com"
const enc = new TextEncoder()
const b64url = (bytes: Uint8Array | string) =>
  btoa(typeof bytes === "string" ? bytes : String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

// The app's JWT (RS256, 9 minutes, backdated a minute for clock skew), signed with the PKCS#8 private key.
async function appJwt(cfg: AppConfig) {
  const der = Uint8Array.from(atob(cfg.privateKey.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0))
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"])
  const now = Math.floor(Date.now() / 1000)
  const body = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: cfg.appId }))}`
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(body)))
  return `${body}.${b64url(sig)}`
}

function gh(token: string, scheme: "Bearer" | "token" = "token") {
  return async <T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; data: T }> => {
    const r = await fetch(`${API}${path}`, {
      method: init.method ?? "GET",
      headers: { authorization: `${scheme} ${token}`, accept: "application/vnd.github+json", "user-agent": "replica-copilot-poc", "x-github-api-version": "2022-11-28", ...(init.body ? { "content-type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    })
    return { status: r.status, data: (await r.json().catch(() => ({}))) as T }
  }
}

export async function openPullRequest(cfg: AppConfig, repo: string, branch: string, title: string, body: string, files: PrFile[], message: string): Promise<PrResult> {
  const asApp = gh(await appJwt(cfg), "Bearer")
  const install = await asApp<{ id?: number }>(`/repos/${repo}/installation`)
  if (install.status === 404 || !install.data.id) return { ok: false, error: "not-installed", install: `https://github.com/apps/${cfg.slug}/installations/new` }
  const [, name] = repo.split("/")
  const minted = await asApp<{ token?: string }>(`/app/installations/${install.data.id}/access_tokens`, {
    method: "POST", body: { repositories: [name], permissions: { contents: "write", pull_requests: "write" } },
  })
  if (!minted.data.token) return { ok: false, error: "github", detail: `token ${minted.status}` }
  const api = gh(minted.data.token)

  const meta = await api<{ default_branch?: string; owner?: { login: string } }>(`/repos/${repo}`)
  if (!meta.data.default_branch) return { ok: false, error: "no-repo" }
  const base = meta.data.default_branch
  // One pull request per prototype branch: a second click returns the one already open.
  const open = await api<{ html_url: string; number: number }[]>(`/repos/${repo}/pulls?state=open&head=${meta.data.owner?.login}:${encodeURIComponent(branch)}`)
  if (open.status === 200 && open.data.length) return { ok: true, url: open.data[0].html_url, number: open.data[0].number, reused: true }

  // Commit on top of the branch if it exists, otherwise on top of the default branch.
  const existing = await api<{ object?: { sha: string } }>(`/repos/${repo}/git/ref/heads/${branch}`)
  const head = await api<{ object?: { sha: string } }>(`/repos/${repo}/git/ref/heads/${base}`)
  const parent = existing.data.object?.sha ?? head.data.object?.sha
  if (!parent) return { ok: false, error: "github", detail: `ref ${head.status}` }
  const parentCommit = await api<{ tree?: { sha: string } }>(`/repos/${repo}/git/commits/${parent}`)
  const tree = await api<{ sha?: string }>(`/repos/${repo}/git/trees`, {
    method: "POST", body: { base_tree: parentCommit.data.tree?.sha, tree: files.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.content })) },
  })
  const commit = await api<{ sha?: string }>(`/repos/${repo}/git/commits`, { method: "POST", body: { message, tree: tree.data.sha, parents: [parent] } })
  if (!commit.data.sha) return { ok: false, error: "github", detail: `commit ${commit.status}` }
  const ref = existing.data.object
    ? await api(`/repos/${repo}/git/refs/heads/${branch}`, { method: "PATCH", body: { sha: commit.data.sha } })
    : await api(`/repos/${repo}/git/refs`, { method: "POST", body: { ref: `refs/heads/${branch}`, sha: commit.data.sha } })
  if (ref.status >= 300) return { ok: false, error: "github", detail: `ref ${ref.status}` }

  const pr = await api<{ html_url?: string; number?: number; message?: string }>(`/repos/${repo}/pulls`, { method: "POST", body: { title, head: branch, base, body, maintainer_can_modify: true } })
  if (!pr.data.html_url || !pr.data.number) return { ok: false, error: "github", detail: `pull ${pr.status} ${pr.data.message ?? ""}`.trim() }
  return { ok: true, url: pr.data.html_url, number: pr.data.number, reused: false }
}
