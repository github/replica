# Copilot start page, team memory and agent patterns — design

Date: 2026-12-11 · Branch: `copilot/advisor` · Status: draft for Daniel's approval
Extends: [Copilot as trusted advisor](2026-12-11-copilot-advisor-design.md). Everything there still holds unless this document changes it.

## Intent

The advisor design makes Copilot the one AI in Replica, looking at prototypes through four lenses. Daniel wants three more things so that Copilot feels like a teammate who remembers, and so the experience shows the right agent pattern at the right moment:

1. A **Copilot-centred start page** for new prototypes, replacing the Ensemble "What should the team build?" screen and its four seats.
2. **Team memory with AgentDB's rules**: every memory Copilot uses has an owner, a purpose, an expiry and a source, and can describe itself.
3. A **knowledge graph** over that memory, on free open vocabularies, modelled on Graphiti's temporal approach, so Copilot can follow links ("this decision replaced that one") when it advises.
4. The **Agents & Humans patterns** (the MIT `@agentsandhumans/patterns-core` primitives and the pattern library), shown by Replica at the moments they belong to.

Daniel is happy to publish AgentDB's ideas and the A&H patterns in this public, MIT-licensed fork.

## Goals

- The start page at `/repositories/:id/new` is Copilot's: Copilot's mark is the hero, you describe the prototype to Copilot, and Copilot's checks, memories and plan appear under the box only when there is something to say.
- Copilot advice (start page and canvas Advisor panel) uses the team's approved memories and the graph around the prototype, and says which memory a point is based on.
- People can keep, correct or forget a memory from wherever it is shown.
- A small, fixed set of A&H patterns is ported to Primer and shown by a single moment map.

## Non-goals

- Running GraphRAG, Graphiti, LightRAG or any Python service. No graph database server. No second model key: Copilot is the only model.
- A graph explorer screen. The graph feeds Copilot and the memory cards; a visual explorer is later.
- AgentDB's DuckDB engine, CLI, capability tokens or MCP server.
- Porting the whole A&H library. Only the patterns in the moment map below.
- Changing how the learning review flow decides what becomes a memory.

## Anti-goals

- A memory shown without its owner, expiry and source.
- A share or memory link that lets someone read what their repository permission would not.
- Copilot presenting a remembered decision as its own opinion, or inventing a memory.
- More than one pattern competing for attention on the same surface at once.
- Bringing back Ensemble seats, names or the orb under another name.

## Constraints

- Everything new is behind `REPLICA_ADVISOR_ENABLED`. With it off, Replica behaves as upstream, including `/repositories/:id/new`.
- Memory lives in the existing `packages/learning` store and its contracts (scope, purpose grants, approval, append-only audit). AgentDB's rules are added on top, not as a parallel store.
- Copilot output and memory text are untrusted: rendered as text, length-capped, passed through the learning package's untrusted-input handling before reaching any prompt.
- Graph data stays in Hub's PostgreSQL. No new extension (Apache AGE is a possible later step, not required).
- Ported pattern code keeps the A&H MIT notice and is restyled with Primer and `--hub-*` tokens; no A&H CSS ships.
- Copilot spend counts against the advisor cap (default 20 asks per repository per hour), including brief checks and graph extraction.

## Approaches considered

**Memory**
1. **AgentDB's rules on Replica's existing memory** *(chosen)* — least new code, reuses scope/approval/audit Replica already trusts.
2. AgentDB itself as a sidecar via its planned MCP server — the real thing, but its SDK and MCP server are unbuilt and it means two memory systems.
3. Patterns only, memory unchanged — drops half the request.

**Graph**
1. **Native, Copilot-extracted, Graphiti-style temporal graph in Postgres** *(chosen)* — no Python, no extra key, costs capped.
2. Run Microsoft GraphRAG as a job — in maintenance mode, expensive indexing, needs an OpenAI/Azure key.
3. Ontology and JSON-LD export only — cheapest, but gives Copilot nothing now.

**Start page** — layout A "composer first" with branding option 1 "Copilot is the hero" *(chosen in the visual companion over a side-panel layout and a step-by-step interview)*.

## The design

### 1. Start page (`/repositories/:id/new`, flag on)

```
                    ┌────┐
                    │ ✦  │   ← Copilot octicon (Primer CopilotIcon), 64px, dark tile
                    └────┘
             (Replica mark) Replica · Copilot
               What should we prototype?
   Describe it. Copilot checks it through four lenses and
          remembers what this team already decided.
 ┌──────────────────────────────────────────────────────────┐
 │ A faster checkout for returning customers…               │
 │                                                          │
 │ (Product ✓) (Engineering) (Design) (Content)   [Ask Copilot to build ↑] │
 └──────────────────────────────────────────────────────────┘
 ▍Copilot remembers: "Guest checkout must stay — legal"       ← memory card (0–3)
 ▍Owner Priya · expires in 60 days · from review of #412  [Keep] [Correct] [Forget]
 ┆ DELEGATION  Copilot will build: one desktop flow…  Won't: touch payments  ← one pattern slot
```

- Replaces the brief part of `new-prototype-page`. The template picker and "Add details" (change / audience / outcome) stay, under a **Details** button in the composer. Device choice (phone / desktop) is a detail, not a seat.
- No orb, no seats, no "Replica × Ensemble".
- **Lens chips.** They show which lenses Copilot will check after the first build. Before a build only **Product** runs, on the brief: when the person pauses typing for 3 seconds with at least 60 characters, Copilot runs one brief check (at most once per 30 seconds, counted against the cap). Product turns green with ✓ when Copilot found no gaps, or shows a count ("Product · 2") that opens the points inline. The other three chips are labels until a build exists. *(My call: automatic on pause, because "light up as you type" was the chosen behaviour; the throttle keeps cost bounded.)*
- **Memory cards.** Up to three approved memories relevant to the brief (see 2). Hidden until the brief has 60 characters.
- **Pattern slot.** One pattern at a time, chosen by the moment map (see 4). On this page: Delegation once Copilot has checked the brief.
- **Delegation is the go button** *(Daniel's decision)*. After the brief check, Copilot's readback ("I'll build: … · I won't touch: …") appears with **That's right, build it**, which replaces "Ask Copilot to build". If Copilot could not establish a scope (A&H "No Scope"), the button is disabled with the reason and the person edits the brief. The brief check therefore returns a structured reply: `{ willBuild: string[], wontTouch: string[], productPoints: string[], scopeClear: boolean }`, each list capped at 5 short items. Before the check finishes, or if Copilot is not connected, the plain "Ask Copilot to build" button works as upstream.
- **Ask Copilot to build** keeps Replica's existing submission (copy prompt or open in Copilot), with the brief, accepted Product points and cited memories added to the prompt.
- Copilot not connected: the chips and memory cards are replaced by one line and a link to the connect wizard; the box still works as upstream.

### 2. Team memory with AgentDB's rules

Memories are the learning store's memories. Four rules are added for any memory Copilot surfaces or creates:

| AgentDB rule | In Replica |
|---|---|
| Born with an owner | `owner`: the GitHub login of the person who approved it. Existing approved memories take the approving reviewer from their approval record. |
| Born with an expiry | `expiresAt` is required on new memories: default 90 days, maximum 365. Existing memories without one are still shown, labelled "No expiry", with a **Set expiry** action, and are ranked below memories that have one. |
| Has a purpose | `purpose`: one of the learning package's existing grant purposes (review, instruction, evaluation) plus a one-line reason ("why we keep this"). |
| Describes itself | `describeMemory(memory)` returns a plain card: what, owner, why, until when, from where (evidence links). The same text is what Copilot is given, so people and Copilot see one description. |

- **Where memories come from**: the existing review-learning flow, plus **Remember this** on an advisor point or brief check, which creates a memory *proposal* that goes through the normal approval step. Copilot never creates an approved memory by itself.
- **Keep** extends the expiry by the default period. Expiry is part of what a reviewer approves (`memoryContentDigest`), so Keep writes a new memory version with the new expiry and approves it in the same audited action; it is not a silent edit. **Correct** opens the existing learning edit/approval flow. **Forget** uses the existing `retireMemory`, so Undo is the existing restore path. *(My call: keeps the learning contracts and conformance suite unchanged.)*
- Owner and purpose are derived at read time from the approval record and the grant, not new stored fields, so existing approvals stay valid. *(My call.)*
- **Who may act**: anyone with write access to the repository may Keep, Correct, Forget or Remember this; read access sees cards. Every action is audited with the person's login. *(My call; Daniel can tighten to admins only.)*
- **Sharing**: "Copy link" opens the memory card for people who already have read access to the repository. No capability tokens. *(My call: AgentDB's tokens would bypass Hub's repository permission model.)*
- **Scope**: repository- and product-scoped memories only for now; organization and team scopes later. *(My call.)*
- **Relevance**: memories in that scope, ranked by the existing `recall` scoring over the brief text (or build summary), then by graph distance (see 3), then by recency; expired memories are never surfaced.

### 3. Knowledge graph (Graphiti model, free ontologies)

Two Hub tables, keyed to the learning scope:

- `knowledge_entity`: id, scope (repository), kind, name, summary, created_at. Kinds come from a small fixed ontology.
- `knowledge_edge`: id, scope, from_entity, to_entity, relation, fact (one sentence), source (memory id / review comment / advisor advice / brief), valid_at, invalid_at, created_at, expires_at.

Following Graphiti, an edge is not deleted when a newer fact contradicts it: the newer fact sets the older edge's `invalid_at`. Edges inherit their memory's expiry. When a memory leaves effect (retired, expired, consent withdrawn, evidence redacted), its edges and any entities left with no edges are **deleted**, because the graph is a rebuildable index and must not keep text the learning store no longer may use. A full rebuild from the store is available as a job. *(My call.)*

**Ontology** (free, open vocabularies; terms used as names, exported as JSON-LD):

- Entity kinds: Prototype, Screen, Person, Audience, Decision, Constraint, Lens (`schema:CreativeWork`, `schema:Person`, `schema:Audience`, `skos:Concept` for lenses and themes).
- Relations: `prov:wasAttributedTo` (owner), `prov:wasDerivedFrom` (source), `prov:wasInvalidatedBy` (replaced), `dcterms:replaces`, `dcterms:subject` (lens/theme), plus Replica relations `appliesTo`, `contradicts`, `constrains`.
- `GET …/memory/:id.jsonld` returns a memory and its edges as JSON-LD for export. *(Builder may defer this endpoint to a second slice.)*

**Building the graph.** The graph is a derived index over **approved, in-effect memories only**. Review comments, advice and briefs reach it only after they become approved memories. *(My call: nothing unapproved can reach Copilot as "team context", which is the anti-goal.)* The `advise` subcommand gets an `extract` mode: given newly approved memories, Copilot returns entities and edges as JSON (validated with zod; unknown kinds or relations are dropped). It runs as the same kind of background job, on memory approval and after each build's advice, and counts against the cap.

**Using the graph (Graphiti/GraphRAG "local search").** When Copilot advises on a brief or build, the job collects the prototype's entities, walks valid edges up to two hops with a recursive query, and passes the memory cards and facts found (max 12 facts, length-capped) to the prompt as "Team context", each with its memory id. Advice may cite memory ids; the panel shows "Based on: <memory>" with the card on hover. A big-picture per-theme summary ("global search") is out of scope for now.

### 4. Agent patterns at the right moment

`@agentsandhumans/patterns-core` (MIT, headless) is copied into `hub/client/utils/agent-patterns-core/` with an MIT notice. The source package declares MIT but has no LICENSE file, so the notice reads "Copyright (c) 2026 Agents & Humans contributors" unless Daniel names another holder. *(My call.)* The library patterns used are ported as Primer components under `hub/client/components/agent-pattern-*`, each with Hub Storybook stories that mirror the A&H story names. One file, the **moment map**, decides what shows where:

| Moment | Pattern (A&H story) | Surface |
|---|---|---|
| Brief checked by Copilot | Delegation — "Drafting", "Confirmed", "No Scope" | Start page slot |
| A memory is relevant | Memory — "New Memory", "Correct", "Delete", "Undo Delete" | Start page cards, Advisor panel "Based on", Learnings page |
| Copilot is checking / advising | Ambient Status — "Quiet", "Job Finished", "Stuck" | Chip area, Advisor panel footer |
| Hub refuses an ask (403 no write access, 409 no build/stale, 429 cap) | Agent Workflow — "Server refuses the approval" | Wherever the ask was made, with the plain reason and next step |
| Copilot not connected | Permissions — "Refused Request" | Start page and Advisor panel, linking to the wizard |
| "Make it a note" hands advice back | Human Handoff — "Ready To Review", "Accepted" | Advisor panel |

Rules: one pattern per surface at a time (refusals beat everything, then status, then the moment's own pattern); a pattern appears only on its trigger; dismissing one hides it for that prototype. Patterns not in the table (budget, emergency stop, evals, drift, roster) are out of scope.

## Sequencing

This is a follow-on to the advisor plan: that plan's table, job, cap and canvas panel are built first, then this design's plan. The brief check is the first Hub-session (non-canvas) advisor route. *(My call.)*

## Left to the builder

- Exact Primer composition of each ported pattern, within the stories above.
- Brief-check storage: a row in `advisor_advice` with a nullable build and a brief digest, expiring after a day, or an in-memory job result; either is fine if repeat checks of the same brief are free.
- Whether `owner`/`purpose` are new record fields in the learning contracts or derived at read time from approval records, as long as the conformance suite passes.
- Index choices for the two graph tables and the recursive walk.
- Test layout per `docs/testing-and-review.md`: unit tests for `describeMemory`, relevance ranking, extract-reply parsing and the moment map; DB tests for the graph tables and edge invalidation; route tests for memory actions' permissions; stories for every ported pattern state and every start-page state (empty, checking, checked, memories, refused, not connected).
