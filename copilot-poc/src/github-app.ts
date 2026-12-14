// Create PR through a GitHub App. The app is installed per repository by the people who own it, holds only
// Contents (write), Pull requests (write) and Metadata (read), and gets a short-lived token scoped to the one
// repository for each pull request. Sign-in itself still asks for no repository access.

export interface AppConfig {
  appId: string
  privateKey: string
  slug: string
}
export interface PrFile {
  path: string
  content: string
}
export type PrResult =
  | { ok: true; url: string; number: number; reused: boolean }
  | { ok: false; error: "not-installed" | "no-repo" | "github"; detail?: string; install?: string }

const API = "https://api.github.com"
const enc = new TextEncoder()
const b64url = (bytes: Uint8Array | string) =>
  btoa(typeof bytes === "string" ? bytes : String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")

// The app's JWT (RS256, 9 minutes, backdated a minute for clock skew), signed with the PKCS#8 private key.
async function appJwt(cfg: AppConfig) {
  const der = Uint8Array.from(atob(cfg.privateKey.replace(/-----[^-]+-----|\s/g, "")), (c) =>
    c.charCodeAt(0),
  )
  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const now = Math.floor(Date.now() / 1000)
  const body = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: cfg.appId }))}`
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(body)))
  return `${body}.${b64url(sig)}`
}

function gh(token: string, scheme: "Bearer" | "token" = "token") {
  return async <T>(
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<{ status: number; data: T }> => {
    const r = await fetch(`${API}${path}`, {
      method: init.method ?? "GET",
      headers: {
        authorization: `${scheme} ${token}`,
        accept: "application/vnd.github+json",
        "user-agent": "replica-copilot-poc",
        "x-github-api-version": "2022-11-28",
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
    })
    return { status: r.status, data: (await r.json().catch(() => ({}))) as T }
  }
}

export async function openPullRequest(
  cfg: AppConfig,
  repo: string,
  branch: string,
  title: string,
  body: string,
  files: PrFile[],
  message: string,
): Promise<PrResult> {
  const asApp = gh(await appJwt(cfg), "Bearer")
  const install = await asApp<{ id?: number }>(`/repos/${repo}/installation`)
  if (install.status === 404 || !install.data.id)
    return {
      ok: false,
      error: "not-installed",
      install: `https://github.com/apps/${cfg.slug}/installations/new`,
    }
  const [, name] = repo.split("/")
  const minted = await asApp<{ token?: string }>(
    `/app/installations/${install.data.id}/access_tokens`,
    {
      method: "POST",
      body: { repositories: [name], permissions: { contents: "write", pull_requests: "write" } },
    },
  )
  if (!minted.data.token) return { ok: false, error: "github", detail: `token ${minted.status}` }
  const api = gh(minted.data.token)

  const meta = await api<{ default_branch?: string; owner?: { login: string } }>(`/repos/${repo}`)
  if (meta.status !== 200 || !meta.data.default_branch || !meta.data.owner?.login)
    return { ok: false, error: "no-repo" }
  const base = meta.data.default_branch
  if (branch === base || !/^copilot\/[a-f0-9]{32}$/.test(branch))
    return { ok: false, error: "github", detail: "unsafe proposal branch" }
  // One pull request per prototype branch: a second click returns the one already open.
  const open = await api<{ html_url: string; number: number }[]>(
    `/repos/${repo}/pulls?state=open&head=${meta.data.owner?.login}:${encodeURIComponent(branch)}`,
  )
  if (open.status !== 200 || !Array.isArray(open.data))
    return { ok: false, error: "github", detail: `pull lookup ${open.status}` }
  if (open.data.length)
    return { ok: true, url: open.data[0].html_url, number: open.data[0].number, reused: true }

  // Commit on top of the branch if it exists, otherwise on top of the default branch.
  const existing = await api<{ object?: { sha: string } }>(`/repos/${repo}/git/ref/heads/${branch}`)
  const head = await api<{ object?: { sha: string } }>(`/repos/${repo}/git/ref/heads/${base}`)
  // Never update a pre-existing branch without a matching open proposal. A failed
  // lookup is not proof that a branch does not exist.
  if (existing.status !== 404)
    return {
      ok: false,
      error: "github",
      detail: `proposal branch unavailable (${existing.status})`,
    }
  const parent = head.data.object?.sha
  if (head.status !== 200 || !parent || !/^[a-f0-9]{40}$/.test(parent))
    return { ok: false, error: "github", detail: `ref ${head.status}` }
  const parentCommit = await api<{ tree?: { sha: string } }>(`/repos/${repo}/git/commits/${parent}`)
  const baseTree = parentCommit.data.tree?.sha
  if (parentCommit.status !== 200 || !baseTree || !/^[a-f0-9]{40}$/.test(baseTree))
    return { ok: false, error: "github", detail: `parent tree ${parentCommit.status}` }
  const tree = await api<{ sha?: string }>(`/repos/${repo}/git/trees`, {
    method: "POST",
    body: {
      base_tree: baseTree,
      tree: files.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.content })),
    },
  })
  if (tree.status !== 201 || !tree.data.sha || !/^[a-f0-9]{40}$/.test(tree.data.sha))
    return { ok: false, error: "github", detail: `tree ${tree.status}` }
  const commit = await api<{ sha?: string }>(`/repos/${repo}/git/commits`, {
    method: "POST",
    body: { message, tree: tree.data.sha, parents: [parent] },
  })
  if (commit.status !== 201 || !commit.data.sha || !/^[a-f0-9]{40}$/.test(commit.data.sha))
    return { ok: false, error: "github", detail: `commit ${commit.status}` }
  const ref = await api(`/repos/${repo}/git/refs`, {
    method: "POST",
    body: { ref: `refs/heads/${branch}`, sha: commit.data.sha },
  })
  if (ref.status >= 300) return { ok: false, error: "github", detail: `ref ${ref.status}` }

  const pr = await api<{ html_url?: string; number?: number; message?: string }>(
    `/repos/${repo}/pulls`,
    { method: "POST", body: { title, head: branch, base, body, maintainer_can_modify: true } },
  )
  if (!pr.data.html_url || !pr.data.number)
    return {
      ok: false,
      error: "github",
      detail: `pull ${pr.status} ${pr.data.message ?? ""}`.trim(),
    }
  return { ok: true, url: pr.data.html_url, number: pr.data.number, reused: false }
}

// ---- Changes: what Copilot's branch or pull request really changes ----
// Read-only, with a token scoped to the one repository and holding only Contents and Pull requests read. As in
// Replica's Hub, where each pushed commit is one Build, each commit is one revision. Files are GitHub's own
// patches: nothing is reconstructed here.
export interface ChangeFile {
  path: string
  status: string
  additions: number
  deletions: number
  patch: string | null // null: binary, a rename with no edits, or too large for GitHub (or this view) to show
}
export interface ChangeRevision {
  sha: string
  title: string
  author: string
  files: ChangeFile[]
}
export type ChangesResult =
  | {
      ok: true
      source: "pull" | "branch"
      repo: string
      base: string
      head: string
      url: string
      files: ChangeFile[]
      revisions: ChangeRevision[]
      more: number // earlier commits (of the first 100 listed) left out of revisions; files still covers them
    }
  | { ok: false; error: "not-installed" | "no-repo" | "no-branch" | "github"; detail?: string }

const MAX_REVISIONS = 20
const MAX_FILES = 100
const MAX_PATCH = 60_000
const SHA = /^[a-f0-9]{40}$/
const PROPOSAL_BRANCH = /^copilot\/[a-f0-9]{32}$/

function changeFiles(raw: unknown): ChangeFile[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, MAX_FILES).flatMap((f: Record<string, unknown> | null) => {
    if (!f || typeof f.filename !== "string") return []
    return [
      {
        path: f.filename.slice(0, 300),
        status: typeof f.status === "string" ? f.status.slice(0, 20) : "modified",
        additions: Number(f.additions) || 0,
        deletions: Number(f.deletions) || 0,
        patch: typeof f.patch === "string" && f.patch.length <= MAX_PATCH ? f.patch : null,
      },
    ]
  })
}
const githubUrl = (u: unknown) =>
  typeof u === "string" && u.startsWith("https://github.com/") ? u : null

export async function readChanges(
  cfg: AppConfig,
  repo: string,
  target: { pull: number } | { branch: string },
): Promise<ChangesResult> {
  if (
    "pull" in target
      ? !Number.isInteger(target.pull) || target.pull < 1
      : !PROPOSAL_BRANCH.test(target.branch)
  )
    return { ok: false, error: "github", detail: "unsafe target" }
  const asApp = gh(await appJwt(cfg), "Bearer")
  const install = await asApp<{ id?: number }>(`/repos/${repo}/installation`)
  if (install.status === 404 || !install.data.id) return { ok: false, error: "not-installed" }
  const minted = await asApp<{ token?: string }>(
    `/app/installations/${install.data.id}/access_tokens`,
    {
      method: "POST",
      body: {
        repositories: [repo.split("/")[1]],
        permissions: { contents: "read", pull_requests: "read" },
      },
    },
  )
  if (!minted.data.token) return { ok: false, error: "github", detail: `token ${minted.status}` }
  const api = gh(minted.data.token)

  let source: "pull" | "branch", base: string, head: string, url: string | null
  let files: unknown, commits: unknown
  if ("pull" in target) {
    const pr = await api<{ html_url?: string; base?: { ref?: string }; head?: { ref?: string } }>(
      `/repos/${repo}/pulls/${target.pull}`,
    )
    if (pr.status === 404) return { ok: false, error: "no-branch" }
    url = githubUrl(pr.data.html_url)
    if (pr.status !== 200 || !url || !pr.data.base?.ref || !pr.data.head?.ref)
      return { ok: false, error: "github", detail: `pull ${pr.status}` }
    const [list, changed] = await Promise.all([
      api<unknown>(`/repos/${repo}/pulls/${target.pull}/commits?per_page=100`),
      api<unknown>(`/repos/${repo}/pulls/${target.pull}/files?per_page=100`),
    ])
    if (list.status !== 200 || changed.status !== 200)
      return { ok: false, error: "github", detail: `pull lists ${list.status} ${changed.status}` }
    source = "pull"
    base = pr.data.base.ref
    head = pr.data.head.ref
    files = changed.data
    commits = list.data
  } else {
    const meta = await api<{ default_branch?: string }>(`/repos/${repo}`)
    if (meta.status !== 200 || !meta.data.default_branch) return { ok: false, error: "no-repo" }
    base = meta.data.default_branch
    head = target.branch
    const cmp = await api<{ html_url?: string; files?: unknown; commits?: unknown }>(
      `/repos/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`,
    )
    if (cmp.status === 404) return { ok: false, error: "no-branch" }
    url = githubUrl(cmp.data.html_url)
    if (cmp.status !== 200 || !url)
      return { ok: false, error: "github", detail: `compare ${cmp.status}` }
    source = "branch"
    files = cmp.data.files
    commits = cmp.data.commits
  }

  const shas = (Array.isArray(commits) ? commits : [])
    .map((c: { sha?: unknown } | null) => c?.sha)
    .filter((s): s is string => typeof s === "string" && SHA.test(s))
  const shown = shas.slice(-MAX_REVISIONS)
  const revisions: ChangeRevision[] = []
  for (const sha of shown) {
    const one = await api<{
      files?: unknown
      author?: { login?: string } | null
      commit?: { message?: string; author?: { name?: string } }
    }>(`/repos/${repo}/commits/${sha}`)
    if (one.status !== 200) return { ok: false, error: "github", detail: `commit ${one.status}` }
    revisions.push({
      sha,
      title: (one.data.commit?.message ?? "").split("\n")[0].slice(0, 120) || sha.slice(0, 7),
      author: (one.data.author?.login ?? one.data.commit?.author?.name ?? "unknown").slice(0, 60),
      files: changeFiles(one.data.files),
    })
  }
  return {
    ok: true,
    source,
    repo,
    base,
    head,
    url,
    files: changeFiles(files),
    revisions,
    more: shas.length - shown.length,
  }
}

// ---- Private repositories, without asking sign-in for repository access ----
// The app can see the repositories it is installed on. For each, GitHub tells it the person's permission there;
// a repository counts only when they can push. The person is matched by numeric GitHub id, not just login, so a
// renamed or recycled username can't borrow someone else's access.
const PUSH = new Set(["admin", "maintain", "write"])
async function personCanPush(
  api: ReturnType<typeof gh>,
  repo: string,
  login: string,
  githubId: number,
) {
  const perm = await api<{ permission?: string; role_name?: string; user?: { id?: number } }>(
    `/repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`,
  )
  if (perm.status !== 200 || perm.data.user?.id !== githubId) return false
  return PUSH.has(perm.data.permission ?? "") || PUSH.has(perm.data.role_name ?? "")
}

export async function appCanPush(
  cfg: AppConfig,
  repo: string,
  login: string,
  githubId: number,
): Promise<{ installed: boolean; push: boolean; private?: boolean }> {
  const asApp = gh(await appJwt(cfg), "Bearer")
  const install = await asApp<{ id?: number }>(`/repos/${repo}/installation`)
  if (!install.data.id) return { installed: false, push: false }
  const minted = await asApp<{ token?: string }>(
    `/app/installations/${install.data.id}/access_tokens`,
    {
      method: "POST",
      body: { repositories: [repo.split("/")[1]], permissions: { metadata: "read" } },
    },
  )
  if (!minted.data.token) return { installed: true, push: false }
  const api = gh(minted.data.token)
  const meta = await api<{ private?: boolean }>(`/repos/${repo}`)
  return {
    installed: true,
    push: await personCanPush(api, repo, login, githubId),
    private: meta.data.private,
  }
}

// Repositories the app is installed on where this person can push (at most 50), for the repository menu.
export async function appReposFor(
  cfg: AppConfig,
  login: string,
  githubId: number,
): Promise<{ name: string; description: string }[]> {
  const asApp = gh(await appJwt(cfg), "Bearer")
  const installs = await asApp<{ id: number }[]>("/app/installations?per_page=50")
  if (installs.status !== 200 || !Array.isArray(installs.data)) return []
  const out: { name: string; description: string }[] = []
  let checks = 0 // a hard cap on GitHub calls per lookup, however many repositories the app is installed on
  for (const inst of installs.data.slice(0, 20)) {
    const minted = await asApp<{ token?: string }>(`/app/installations/${inst.id}/access_tokens`, {
      method: "POST",
      body: { permissions: { metadata: "read" } },
    })
    if (!minted.data.token) continue
    const api = gh(minted.data.token)
    const list = await api<{ repositories?: { full_name: string; description: string | null }[] }>(
      "/installation/repositories?per_page=100",
    )
    for (const r of list.data.repositories ?? []) {
      if (out.length >= 50 || checks >= 100) return out
      checks++
      if (await personCanPush(api, r.full_name, login, githubId))
        out.push({ name: r.full_name, description: r.description ?? "" })
    }
  }
  return out
}
