# Ensemble collaboration (experimental)

Ensemble is an opt-in collaboration mode for Hub: four seats (Product, Forge, Loom, and Echo) work on one single-document prototype, each seat may change only what its role allows, and only a person can accept proposals or approve a version. It is an independent experiment built on Replica, not a GitHub product or partnership. "Ensemble" is a working name.

With the flag off, Hub behaves as before: no Ensemble route is mounted, the API path is indistinguishable from any unknown path, and the client page explains that the feature is not enabled.

## Enable it

Set `REPLICA_ENSEMBLE_ENABLED=true` for the API process. Any value other than `true`, `false`, or empty stops startup with a configuration error. Ensemble also needs Hub's review access checks, so it mounts only where review comments are available.

Open `/repositories/:repositoryId/ensemble`. There is no navigation entry yet; the page sits under the Prototypes section. When Ensemble is mounted, `GET /api/workspace` includes `ensembleAvailable: true` and Welcome adds a "Start a collaborative prototype" card. With Ensemble off, the field is omitted and Welcome is unchanged.

## The flow

```mermaid
flowchart LR
  B[Brief] --> P[Product frames<br/>acceptance criteria]
  P --> F[Forge builds<br/>baseline]
  F --> L[Loom proposes<br/>presentation edits]
  F --> E[Echo proposes<br/>content edits]
  L --> V{Policy check}
  E --> V
  V -- outside scope --> C[One correction<br/>attempt] --> V
  V -- admitted --> H[Person accepts<br/>or rejects]
  H --> M[Merge accepted<br/>proposals]
  M --> A[Person approves<br/>exact version]
```

1. A person writes a brief. Product frames acceptance criteria; it cannot change the artifact.
2. Forge creates the baseline HTML document.
3. Loom and Echo propose edits against the same baseline, concurrently. Each proposal is an ordered list of exact find-and-replace edits.
4. Hub validates each proposal outside the model. A proposal that changes anything outside its seat's scope is stored as rejected with structured reasons, and the seat gets one correction attempt.
5. A person accepts or rejects each admitted proposal. The decision names the content hash the person reviewed; a stale hash is refused.
6. Merging applies the accepted proposals in order, revalidating each against the progressively merged document, and creates a version.
7. A person approves that version. Approval is bound to the version's content hash and to a digest of the accepted set, so it is refused if either changed after review.

Every step records an event; the timeline shows only recorded events.

## Seats

| Seat    | Responsibility                                              | May change                                | Correction attempts |
| ------- | ----------------------------------------------------------- | ----------------------------------------- | ------------------- |
| Product | Strategy, requirements, and prioritization                  | Nothing; frames the brief and reviews fit | 0                   |
| Forge   | Engineering: the working baseline and its behavior          | Structure, presentation, content, behavior | 1                   |
| Loom    | Experience design: hierarchy, layout, visual accessibility | Presentation                              | 1                   |
| Echo    | Customer experience: language, clarity, error messages      | Content                                   | 1                   |

Seat contracts live in `server/domains/ensemble/constants.ts`. Research, accessibility, security, and QA are meant to be validators or skills, not extra seats.

## Governance rules

Hub classifies a change by parsing both documents with parse5 and comparing four facets:

- **Structure**: element tree and structural attributes.
- **Presentation**: `class`, `style`, and `<style>` bodies.
- **Content**: text, plus `alt`, `title`, `placeholder`, and the ARIA text attributes.
- **Behavior**: `<script>` bodies and `on*` attributes.

Documents are rejected before classification when they exceed 100 KB, fail to parse cleanly, omit explicit `html`, `head`, and `body` elements, contain frames, embeds, `base`, or `link`, use meta refresh, or reference anything outside the document. External CSS is rejected, including `@import`, `image-set()`, `src()`, CSS escapes, and any `url()` that is not a fragment or a `data:image/` URL.

Rendering is sealed. Previews use an iframe with an empty `sandbox` attribute and a Content Security Policy that blocks scripts, network access, forms, and base changes.

These rules secure single-document HTML artifacts only. They do not validate React or TypeScript components; that needs semantic diffing and file-scope checks that do not exist yet.

The database enforces history: decisions and events are append-only, and an artifact's content, edits, and lineage cannot change after it is written. Session changes use optimistic concurrency on `revision`.

## API

All routes are under `/api/repositories/:repositoryId/ensemble/sessions` and need a Hub browser session with review access to a visible repository. Bearer or agent credentials are not accepted. Mutations require the Hub origin.

| Method and path                                  | Purpose                                         |
| ------------------------------------------------ | ----------------------------------------------- |
| `GET /`                                          | Sessions, seat contracts, and the seat origin   |
| `POST /`                                         | Start a session from `{ title, brief }`         |
| `GET /:sessionId`                                | Session, artifacts, decisions, and events       |
| `POST /:sessionId/proposals/:artifactId/decision` | `{ decision: "accept" \| "reject", contentHash }` |
| `POST /:sessionId/versions`                      | Merge accepted proposals into a version         |
| `POST /:sessionId/versions/:artifactId/approval` | `{ contentHash }`                               |

Errors use stable codes: `stale_content`, `stale_basis`, `nothing_accepted`, `merge_conflict`, `concurrent_change`, `session_closed`, `invalid_decision`, and `human_required`.

## Seat adapters and the public boundary

Seats run behind the `EnsembleSeatAdapter` interface in `server/domains/ensemble/seat-adapter-types.ts`. The adapter receives a task (title, brief, acceptance criteria, guidance) and returns a framed brief, a baseline, or proposed edits. Hub never trusts adapter output: every result goes through the same policy checks, and adapters cannot make decisions.

This fork ships only the scripted adapter in `server/integrations/ensemble-seats/create-scripted-seat-adapter/`. Its output is fixed demonstration content, labelled "Scripted seats" in the interface and stored with origin `SCRIPTED`. Policy checks, hashes, decisions, and events are real.

A model-backed or separately hosted orchestration service can implement the same interface with origin `REMOTE`. Such services, their prompts, and their infrastructure are outside this repository.

## Interface

The pages use Primer React and Primer Primitives inside Hub's existing workspace chrome, following [ADR 0004](../../docs/adr/0004-primer-react-and-primitives.md). `PrimerScope` maps Hub's resolved color mode to Primer's theme. No new `--hub-*` variables are added.

The start page's mark is a hatched ribbon in a glass sphere. Anime.js drifts it continuously with two slow sine motions, so it has a visible pause control (WCAG 2.2.2). With reduced motion it stays at rest, shows no control, and anime.js is not loaded.

The seats popover in the brief composer uses Radix UI's Popover for behavior (focus, dismissal, positioning) and Primer tokens for its look. This is a deliberate exception to ADR 0004, which otherwise holds for Ensemble: Radix supplies behavior only, never visual styles. The popover renders inside the composer rather than at the end of the document so that Primer's color mode still applies.

## Known gaps

- Rounds run synchronously in the request. There is no queue, cancellation, or resumable checkpoint yet.
- Approved guidance is not yet fed back into later rounds; the guidance list is empty.
- Merge conflicts are detected and refused, but there is no conflict-resolution flow.
- No remote adapter, publishing step, or pull request integration exists yet.
- There is no navigation entry. Welcome links to Ensemble, but there is no separate landing page.
