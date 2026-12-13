// An MCP server (Streamable HTTP, stateless JSON responses) so any agent (Claude Code, Codex, Kiro or anything else
// that speaks MCP) can work with Copilot here, on the token owner's own Copilot seat and under the same hourly cap.
// Tokens are personal: created and revoked in Settings, stored only as SHA-256 hashes in the owner's seat.
import "../public/template-data.js"

type Template = {
  slug: string
  name: string
  blurb: string
  areas: string[]
  blocks: Record<string, [string, string, number?]>
}
const TEMPLATES = (globalThis as { REPLICA_TEMPLATE_DATA?: Template[] }).REPLICA_TEMPLATE_DATA ?? []
const layoutLine = (t: Template) =>
  `${t.name}: ${[
    ...new Set(
      t.areas
        .join(" ")
        .split(/\s+/)
        .filter((a) => a !== "."),
    ),
  ]
    .map((a) => t.blocks[a][1])
    .join(", ")}`

export interface AgentSeat {
  fetch(request: Request): Promise<Response>
  listSessions(): Promise<{ id: string; title: string; updatedAt: number }[]>
  getSession(id: string): Promise<Record<string, unknown> | null>
  getLenses(): Promise<Record<string, string>>
  listLearnings(): Promise<{
    learnings: {
      id: string
      title: string
      guidance: string
      theme: string
      status: string
    }[]
  }>
  saveLenses(value: unknown): Promise<Record<string, string> | null>
  takeRender(): Promise<boolean>
  getAgentMode(): Promise<"cloud" | "local">
  putFigmaImage(mime: string, data: string): Promise<string | null>
  addFigmaTemplate(
    ref: { name: string; url: string; imageId: string; importedAt: number },
    brief: string,
    repo?: string,
  ): Promise<{ id: string }>
}
// Renders a page to PNG (Browser Rendering), or null when it can't.
export type Renderer = (url: string, width: number) => Promise<Uint8Array | null>

const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"]
const LENSES = ["Product", "Engineering", "Design", "Content"]
const ID = {
  type: "string",
  pattern: "^[\\w-]{8,64}$",
  description: "A session id from list_sessions or start_prototype.",
}

const TOOLS = [
  {
    name: "list_learnings",
    description:
      "The team's accepted learnings: guidance from earlier prototypes that Copilot follows when it checks a plan, builds a screen or drafts a spec. Read-only; the owner accepts or rejects learnings in Replica.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_templates",
    description: "The low-fidelity starting layouts a prototype can start from.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "start_prototype",
    description:
      "Hand a brief to GitHub Copilot to start a new prototype; you supply the words, Copilot does the work. Copilot checks the brief through the chosen lenses and replies with a plan and, when the scope isn't clear yet, questions with suggested answers.",
    inputSchema: {
      type: "object",
      required: ["brief"],
      properties: {
        brief: {
          type: "string",
          maxLength: 3000,
          description: "What to prototype, in plain words.",
        },
        template: {
          type: "string",
          description: "A template slug from list_templates. Default: default.",
        },
        lenses: {
          type: "array",
          items: { type: "string", enum: LENSES },
          description: "Lenses to check the brief through. Default: Product.",
        },
      },
    },
  },
  {
    name: "reply",
    description:
      "Add a message to a prototype conversation. While the plan has open questions, the reply answers them and Copilot updates the plan; after that, Copilot answers in the conversation.",
    inputSchema: {
      type: "object",
      required: ["session_id", "message"],
      properties: {
        session_id: ID,
        message: { type: "string", maxLength: 3000 },
        lenses: { type: "array", items: { type: "string", enum: LENSES } },
      },
    },
  },
  {
    name: "build_screen",
    description:
      "Build it: GitHub Copilot (the owner's cloud or local agent) designs the prototype's first screen from the brief and plan. Returns the screen and a view-only preview link.",
    inputSchema: {
      type: "object",
      required: ["session_id"],
      properties: { session_id: ID },
    },
  },
  {
    name: "show_screen",
    description:
      "Show a built prototype's screen: returns a PNG image of it (desktop or phone width) and the view-only preview link. 30 renders an hour; doesn't use Copilot asks.",
    inputSchema: {
      type: "object",
      required: ["session_id"],
      properties: {
        session_id: ID,
        device: {
          type: "string",
          enum: ["desktop", "phone"],
          description: "Default desktop (1280 wide); phone is 390 wide.",
        },
      },
    },
  },
  {
    name: "list_sessions",
    description: "The owner's prototype conversations, newest first.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_session",
    description: "One conversation: messages, the latest plan, the built screen if any, and links.",
    inputSchema: {
      type: "object",
      required: ["session_id"],
      properties: { session_id: ID },
    },
  },
  {
    name: "get_lens_files",
    description: "The team's lens files (product.md, engineering.md, design.md, content.md).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "update_lens_file",
    description: "Replace one lens file. Empty text restores the default.",
    inputSchema: {
      type: "object",
      required: ["lens", "text"],
      properties: {
        lens: { type: "string", enum: LENSES },
        text: { type: "string", maxLength: 1500 },
      },
    },
  },
]

const SITE = "https://replica.agentsandhumans.ai/copilot/"
const INSTRUCTIONS = `This server is Replica (Replica × Agents and Humans) at ${SITE}: a GitHub Copilot tool for turning an idea into an interactive prototype. It is not Replika, the AI companion app, and has nothing to do with my.replika.com. Roles: you supply the conversation (the person's brief, answers and feedback); GitHub Copilot, on the owner's Copilot seat and on the agent they chose in Replica (cloud or local), does the planning, designing and building. Don't design screens or write the prototype yourself: pass the person's intent through start_prototype and reply, let Copilot answer, then call build_screen and show_screen. Every result says who supplied the input and which Copilot agent built it. Do everything through these tools; don't open a browser to sign in or look for another site. If the owner is signed out, ask them to sign in at ${SITE}. Every Copilot call counts toward 20 asks an hour. Sample data only; nothing here reads or changes repositories.`

const rpc = (id: unknown, result: unknown) => Response.json({ jsonrpc: "2.0", id, result })
const rpcError = (id: unknown, code: number, message: string, status = 200) =>
  Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, { status })
// Who did what: the calling agent supplied the input; GitHub Copilot on the owner's chosen agent did the work.
const AGENT_LABEL = {
  cloud: "Cloud agent (your Copilot seat, on GitHub)",
  local: "Local agent (Copilot on your machine, via replica-local)",
}
async function credit(seat: AgentSeat, via: string) {
  const mode = await seat.getAgentMode()
  return {
    input_from: `${via} (MCP)`,
    built_by: `GitHub Copilot · ${AGENT_LABEL[mode]}`,
    copilot_agent: mode,
  }
}
// A clickable link to the view-only preview, alongside the text result.
const linkItem = (uri: string, title: string) => ({
  type: "resource_link",
  uri,
  name: "preview",
  title: `Preview: ${title}`.slice(0, 120),
  mimeType: "text/html",
  description: "View-only rendering of the built screen. Open it in a browser.",
})
const withLink = (result: ReturnType<typeof text>, uri: string | null, title: string) =>
  uri ? { ...result, content: [...result.content, linkItem(uri, title)] } : result
const text = (value: unknown, isError = false) => ({
  content: [
    {
      type: "text",
      text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
    },
  ],
  ...(typeof value === "object" && value ? { structuredContent: value } : {}),
  isError,
})

const ERRORS: Record<string, string> = {
  "signed-out": `The token owner is signed out of Replica. Ask them to sign in at ${SITE}, then retry.`,
  capped: "The owner has used 20 Copilot asks this hour. Try again later.",
  "no-copilot": "The owner's account doesn't have Copilot.",
  "bad-session": "That session has no brief yet; start it with start_prototype.",
  "local-offline":
    "The owner chose the Local agent, but their replica-local connector isn't running. Ask them to start it (Replica Settings → Copilot connection) or switch to the Cloud agent.",
  "local-timeout":
    "The owner's Local agent didn't answer in time. Ask them to check replica-local, then retry.",
}

export async function handleMcp(
  request: Request,
  seat: AgentSeat,
  via: string,
  origin: string,
  render?: Renderer,
): Promise<Response> {
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers: { allow: "POST" } })
  const body = await request.text()
  if (body.length > 20_000) return rpcError(null, -32600, "Request too large", 413)
  let msg: {
    jsonrpc?: string
    id?: unknown
    method?: string
    params?: Record<string, unknown>
  }
  try {
    msg = JSON.parse(body)
  } catch {
    return rpcError(null, -32700, "Parse error", 400)
  }
  if (Array.isArray(msg) || msg?.jsonrpc !== "2.0" || typeof msg.method !== "string")
    return rpcError(msg?.id, -32600, "Invalid request", 400)
  if (msg.id === undefined) return new Response(null, { status: 202 }) // notifications need no answer

  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "")
      return rpc(msg.id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: {
          name: "replica-copilot",
          title: "Replica × Agents and Humans (replica.agentsandhumans.ai)",
          version: "0.2.0",
          websiteUrl: SITE,
        },
        instructions: INSTRUCTIONS,
      })
    }
    case "ping":
      return rpc(msg.id, {})
    case "tools/list":
      return rpc(msg.id, { tools: TOOLS })
    case "tools/call": {
      const name = String(msg.params?.name ?? "")
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>
      if (!TOOLS.some((t) => t.name === name))
        return rpcError(msg.id, -32602, `Unknown tool: ${name}`)
      try {
        return rpc(msg.id, await callTool(name, args, seat, via, origin, render))
      } catch (e) {
        return rpc(msg.id, text(e instanceof Error ? e.message : "Something went wrong", true))
      }
    }
    default:
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`)
  }
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  seat: AgentSeat,
  via: string,
  origin: string,
  render?: Renderer,
) {
  const sessionId =
    typeof args.session_id === "string" && /^[\w-]{8,64}$/.test(args.session_id)
      ? args.session_id
      : null
  const lenses = Array.isArray(args.lenses)
    ? args.lenses.filter((l) => LENSES.includes(l as string))
    : null
  const links = (id: string, session?: Record<string, unknown> | null) => ({
    open_in_replica: `${origin}/copilot/#/s/${id}`,
    ...(session?.screen ? { preview: previewLink(origin, session) } : {}),
  })
  const post = async (path: string, payload: unknown) => {
    const r = await seat.fetch(
      new Request(`https://seat${path}`, {
        method: "POST",
        body: JSON.stringify(payload),
        headers: { "content-type": "application/json" },
      }),
    )
    const type = r.headers.get("content-type") ?? ""
    if (type.includes("text/event-stream"))
      return { ok: r.ok, body: { kind: "answer", text: await readAnswer(r) } }
    const parsed = (await r.json().catch(() => ({}))) as Record<string, unknown>
    if (!r.ok)
      throw new Error(
        ERRORS[String(parsed.error)] ??
          `Copilot couldn't answer (${String(parsed.error ?? r.status)}).`,
      )
    return { ok: true, body: parsed }
  }

  switch (name) {
    case "list_learnings": {
      const active = (await seat.listLearnings()).learnings
        .filter((l) => l.status === "active")
        .map(({ id, title, guidance, theme }) => ({
          id,
          title,
          guidance,
          theme,
        }))
      return text({
        learnings: active,
        note: active.length
          ? "Copilot already follows these; mention any that conflict with your brief."
          : "No accepted learnings yet.",
      })
    }
    case "list_templates":
      return text({
        templates: TEMPLATES.map((t) => ({
          slug: t.slug,
          name: t.name,
          blurb: t.blurb,
          layout: layoutLine(t),
        })),
      })
    case "start_prototype": {
      const brief = typeof args.brief === "string" ? args.brief.trim() : ""
      if (brief.length < 3 || brief.length > 3000)
        throw new Error("Give a brief between 3 and 3,000 characters.")
      const template = TEMPLATES.find((t) => t.slug === args.template) ?? TEMPLATES[0]
      const id = crypto.randomUUID()
      const { body } = await post("/message", {
        sessionId: id,
        message: brief,
        lenses: lenses?.length ? lenses : ["Product"],
        layout: layoutLine(template),
        template: template.slug,
        via,
      })
      return text({
        session_id: id,
        template: template.slug,
        ...(await credit(seat, via)),
        ...body,
        next: (body.plan as { scopeClear?: boolean })?.scopeClear
          ? "Scope is clear: call build_screen."
          : "Answer Copilot's questions with reply.",
        links: links(id),
      })
    }
    case "reply": {
      if (!sessionId) throw new Error("Pass a session_id.")
      const message = typeof args.message === "string" ? args.message.trim() : ""
      if (!message || message.length > 3000)
        throw new Error("Give a message up to 3,000 characters.")
      const session = await seat.getSession(sessionId)
      if (!session) throw new Error("No session with that id.")
      const plan = [...((session.messages as { plan?: { scopeClear?: boolean } }[]) ?? [])]
        .reverse()
        .find((m) => m.plan)?.plan
      const { body } = await post("/message", {
        sessionId,
        message,
        lenses: lenses?.length ? lenses : undefined,
        replan: Boolean(plan && !plan.scopeClear),
        via,
      })
      return text({
        session_id: sessionId,
        ...(await credit(seat, via)),
        ...body,
        links: links(sessionId),
      })
    }
    case "build_screen": {
      if (!sessionId) throw new Error("Pass a session_id.")
      const { body } = await post("/screen", { sessionId })
      const session = await seat.getSession(sessionId)
      return withLink(
        text({
          session_id: sessionId,
          ...(await credit(seat, via)),
          screen: body.screen,
          links: links(sessionId, session),
        }),
        session?.screen ? previewLink(origin, session) : null,
        String(session?.title ?? "prototype"),
      )
    }
    case "list_sessions":
      return text({
        sessions: (await seat.listSessions()).map((s) => ({
          ...s,
          updatedAt: new Date(s.updatedAt).toISOString(),
        })),
      })
    case "get_session": {
      if (!sessionId) throw new Error("Pass a session_id.")
      const session = await seat.getSession(sessionId)
      if (!session) throw new Error("No session with that id.")
      return withLink(
        text({ ...session, links: links(sessionId, session) }),
        session.screen ? previewLink(origin, session) : null,
        String(session.title ?? "prototype"),
      )
    }
    case "show_screen": {
      if (!sessionId) throw new Error("Pass a session_id.")
      const session = await seat.getSession(sessionId)
      if (!session) throw new Error("No session with that id.")
      if (!session.screen)
        throw new Error("That prototype isn't built yet. Call build_screen first.")
      const url = previewLink(origin, session),
        title = String(session.title ?? "prototype")
      const width = args.device === "phone" ? 390 : 1280
      const intro = {
        type: "text",
        text: `${title} (${args.device === "phone" ? "phone" : "desktop"}). View-only preview: ${url}`,
      }
      let png: Uint8Array | null = null
      if (render && (await seat.takeRender())) png = await render(url, width).catch(() => null)
      const content: unknown[] = [intro, linkItem(url, title)]
      if (png)
        content.push({
          type: "image",
          data: base64(png),
          mimeType: "image/png",
        })
      else
        content.push({
          type: "text",
          text: "A picture couldn't be made right now (or the 30-an-hour render limit was reached); the link above still works.",
        })
      return {
        content,
        structuredContent: {
          session_id: sessionId,
          ...(await credit(seat, via)),
          preview_url: url,
          rendered: Boolean(png),
        },
        isError: false,
      }
    }
    case "get_lens_files": {
      const files = await seat.getLenses()
      return text({
        files: Object.fromEntries(
          Object.entries(files).map(([k, v]) => [`${k.toLowerCase()}.md`, v]),
        ),
      })
    }
    case "update_lens_file": {
      const lens = String(args.lens ?? "")
      if (!LENSES.includes(lens) || typeof args.text !== "string")
        throw new Error("Pass a lens (Product, Engineering, Design or Content) and its text.")
      const saved = await seat.saveLenses({ [lens]: args.text })
      if (!saved) throw new Error("That couldn't be saved. Keep it under 1,500 characters.")
      return text({ saved: `${lens.toLowerCase()}.md`, text: saved[lens] })
    }
  }
  throw new Error(`Unknown tool: ${name}`)
}

// The same view-only link the Share sheet makes: the preview page carries its state in the link.
function previewLink(origin: string, session: Record<string, unknown>) {
  const plan = [...((session.messages as { plan?: { willBuild?: string[] } }[]) ?? [])]
    .reverse()
    .find((m) => m.plan)?.plan
  const state = {
    built: true,
    title: session.title,
    items: plan?.willBuild ?? [],
    branch: `copilot/${String(session.id).slice(0, 8)}`,
    screen: session.screen,
  }
  return `${origin}/copilot/preview/#${encodeURIComponent(JSON.stringify(state))}`
}

// Copilot's conversational answers stream as server-sent events; an agent gets the whole answer at once.
async function readAnswer(r: Response) {
  const raw = await r.text()
  let answer = ""
  for (const frame of raw.split("\n\n")) {
    if (!frame.startsWith("event: delta")) continue
    try {
      answer += JSON.parse(frame.slice(frame.indexOf("data: ") + 6)).text ?? ""
    } catch {}
  }
  return answer || "Copilot didn't answer. Try again."
}

function base64(bytes: Uint8Array) {
  let s = ""
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
