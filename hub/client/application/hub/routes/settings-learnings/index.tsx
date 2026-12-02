import { useEffect, useRef } from "react"
import { data, useFetcher, useLocation, useOutletContext, useRevalidator } from "react-router"
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router"

import { LearningsPage } from "@pages/learnings-page"
import {
  apiErrorSchema,
  recordIdentifierSchema,
  workspaceResponseSchema,
} from "@application/hub/contracts"
import type {
  LearningHistoryResponse,
  LearningsResponse,
} from "@application/hub/learnings-contracts/types"
import {
  learningDecisionInputSchema,
  learningHistoryResponseSchema,
  learningMutationResponseSchema,
  learningShareInputSchema,
  learningsResponseSchema,
} from "@application/hub/learnings-contracts"
import type { ProductActionResult } from "@application/hub/product-contracts/types"
import { ApiRequestError } from "@application/hub/requests/api-request-error"
import { ProductFormBoundary } from "@application/hub/screens/product-form-boundary"
import { settingsLearnings } from "@application/hub/view-models/settings-learnings"

import { productActionError } from "../product-action-error"
import { requestProductJson } from "../request-product-json"
import type { WorkspaceRouteHandle } from "../workspace/types"

export const handle = { workspaceSection: "learnings" } satisfies WorkspaceRouteHandle

type LearningActionResult = ProductActionResult & { revalidate?: boolean }

function repositoryId(params: LoaderFunctionArgs["params"]) {
  const parsed = recordIdentifierSchema.safeParse(params.repositoryId)
  if (!parsed.success) throw new Response("Invalid repository identifier.", { status: 400 })
  return parsed.data
}

export async function clientLoader({ request, params }: LoaderFunctionArgs) {
  const id = repositoryId(params)
  const response = await requestProductJson(
    request,
    `/api/repositories/${id}/learnings`,
    learningsResponseSchema,
  )
  if (response.repository.id !== id) {
    throw new Response("This repository is not available.", { status: 404 })
  }
  return { ...response, history: await learningHistory(request, response) }
}

// Only a selected learning needs its history, so the list stays one request.
async function learningHistory(
  request: Request,
  response: LearningsResponse,
): Promise<LearningHistoryResponse | null> {
  const learningId = new URL(request.url).searchParams.get("learning")
  if (response.accessDenied || !learningId) return null
  const known = [...response.suggestions, ...response.learnings, ...response.rejected].some(
    (entry) => entry.id === learningId,
  )
  if (!known) return null
  try {
    return await requestProductJson(
      request,
      `/api/repositories/${response.repository.id}/learnings/${encodeURIComponent(learningId)}/history`,
      learningHistoryResponseSchema,
    )
  } catch (error) {
    // A learning can disappear between the two requests; show the list instead.
    // A lost repository is a denial, so it still reaches the error boundary.
    if (learningNotFound(error)) return null
    throw error
  }
}

function learningNotFound(error: unknown) {
  if (!(error instanceof ApiRequestError) || error.status !== 404) return false
  const body = error.body
  return (
    apiErrorSchema.safeParse(body).success &&
    typeof body === "object" &&
    body !== null &&
    (!("code" in body) || body.code !== "repository_not_found")
  )
}

export async function clientAction({ request, params }: ActionFunctionArgs) {
  if (request.method.toUpperCase() !== "POST") {
    return data<ProductActionResult>(
      { saved: false, error: "Method not allowed." },
      { status: 405 },
    )
  }
  const id = repositoryId(params)
  const route = `/repositories/${id}/learnings`
  const form = await request.formData()
  const action = form.get("_action")
  if (typeof action !== "string") {
    return data<ProductActionResult>(
      { saved: false, error: "This learning action is not connected." },
      { status: 400 },
    )
  }
  const source = new URL(action, request.url)
  if (source.origin !== new URL(request.url).origin) {
    return data<ProductActionResult>(
      { saved: false, error: "External form destinations are not supported." },
      { status: 422 },
    )
  }
  try {
    const response =
      source.pathname === `${route}/runs`
        ? await requestProductJson(
            request,
            `/api/repositories/${id}/learnings/runs`,
            learningMutationResponseSchema,
            { method: "POST" },
          )
        : await submitDecision(request, id, route, source, form)
    return data<LearningActionResult>({ saved: true, notice: response.notice })
  } catch (error) {
    if (error instanceof Response) {
      return data<LearningActionResult>(
        {
          saved: false,
          error: await error.text(),
          revalidate: [403, 404, 409].includes(error.status),
        },
        { status: error.status },
      )
    }
    if (error instanceof ApiRequestError && [403, 404, 409, 502, 503].includes(error.status)) {
      return data<LearningActionResult>(
        { saved: false, error: error.message, revalidate: true },
        { status: error.status },
      )
    }
    return productActionError(error)
  }
}

function submitDecision(
  request: Request,
  repositoryId: string,
  route: string,
  source: URL,
  form: FormData,
) {
  const prefix = `${route}/`
  const suffix = source.pathname.endsWith("/share") ? "/share" : "/decision"
  if (!source.pathname.startsWith(prefix) || !source.pathname.endsWith(suffix)) {
    throw new Response("This learning action is not connected.", { status: 400 })
  }
  let learningId: string
  try {
    learningId = decodeURIComponent(source.pathname.slice(prefix.length, -suffix.length))
  } catch {
    throw new Response("Invalid learning identifier.", { status: 400 })
  }
  if (!learningId || learningId.includes("/")) {
    throw new Response("Invalid learning identifier.", { status: 400 })
  }
  const path = `/api/repositories/${repositoryId}/learnings/${encodeURIComponent(learningId)}`
  if (suffix === "/share") {
    const shared = form.get("shared")
    const parsed = learningShareInputSchema.safeParse({
      shared: shared === "true" ? true : shared === "false" ? false : shared,
      ...(shared === "true" ? { digest: form.get("digest") } : {}),
    })
    if (!parsed.success) {
      throw new Response("Choose whether to share this learning.", { status: 422 })
    }
    return requestProductJson(request, `${path}/share`, learningMutationResponseSchema, {
      method: "POST",
      body: parsed.data,
    })
  }
  const decision = form.get("decision")
  const title = form.get("title")
  const input =
    decision === "accept"
      ? {
          decision,
          digest: form.get("digest"),
          ...(form.has("content") ? { content: form.get("content") } : {}),
        }
      : decision === "reject"
        ? { decision, digest: form.get("digest"), reason: form.get("reason") }
        : decision === "retire"
          ? { decision, reason: form.get("reason") }
          : decision === "edit"
            ? {
                decision,
                digest: form.get("digest"),
                // A blank title keeps the stored one, which may be missing on older learnings.
                ...(typeof title === "string" && title.trim() ? { title } : {}),
                content: form.get("content"),
                reason: form.get("reason"),
              }
            : decision === "reinstate"
              ? { decision, digest: form.get("digest"), reason: form.get("reason") }
              : decision === "apply_update"
                ? {
                    decision,
                    proposalId: form.get("proposalId"),
                    ...(typeof title === "string" && title.trim() ? { title } : {}),
                    content: form.get("content"),
                    reason: form.get("reason"),
                  }
                : decision === "dismiss_update"
                  ? { decision, proposalId: form.get("proposalId"), reason: form.get("reason") }
                  : { decision }
  const parsed = learningDecisionInputSchema.safeParse(input)
  if (!parsed.success) {
    throw new Response(parsed.error.issues.map(({ message }) => message).join(" "), { status: 422 })
  }
  return requestProductJson(request, `${path}/decision`, learningMutationResponseSchema, {
    method: "POST",
    body: parsed.data,
  })
}

export function meta({ loaderData }: { loaderData?: { repository: { nameWithOwner: string } } }) {
  return [
    {
      title: loaderData
        ? `Learnings - ${loaderData.repository.nameWithOwner} - Replica Hub`
        : "Replica Hub",
    },
  ]
}

export default function SettingsLearnings({
  loaderData,
}: {
  loaderData: Awaited<ReturnType<typeof clientLoader>>
}) {
  return <SettingsLearningsContent key={loaderData.repository.id} loaderData={loaderData} />
}

function SettingsLearningsContent({
  loaderData,
}: {
  loaderData: Awaited<ReturnType<typeof clientLoader>>
}) {
  const workspace = workspaceResponseSchema.parse(useOutletContext<unknown>())
  const location = useLocation()
  const fetcher = useFetcher<LearningActionResult>()
  const revalidator = useRevalidator()
  const revalidatedResult = useRef<LearningActionResult | undefined>(undefined)
  const busy = fetcher.state !== "idle" || revalidator.state !== "idle"
  const result = busy ? undefined : fetcher.data
  const page = settingsLearnings(workspace, loaderData, location, loaderData.history)
  const detail = !page.accessDenied && page.library.selected !== null
  useEffect(() => {
    if (!result?.revalidate || revalidatedResult.current === result) return
    revalidatedResult.current = result
    void revalidator.revalidate()
  }, [result, revalidator])
  return (
    <ProductFormBoundary
      busy={busy}
      error={!detail && result?.saved === false ? result.error : null}
      notice={result?.saved ? result.notice : null}
      onSubmit={(input) => {
        void fetcher.submit(input, { method: "post" })
      }}
    >
      <LearningsPage actionError={result?.saved === false ? result : null} data={page} />
    </ProductFormBoundary>
  )
}
