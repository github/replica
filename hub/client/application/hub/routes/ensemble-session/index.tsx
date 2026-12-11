import { data, useFetcher } from "react-router"
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router"

import { EnsembleSessionPage } from "@pages/ensemble-session-page"
import {
  ensembleMutationSchema,
  ensembleSessionSchema,
  ensembleSessionsResponseSchema,
} from "@utils/ensemble-session/schemas"
import type { EnsembleSession, EnsembleSessionsResponse } from "@utils/ensemble-session/types"
import type { ProductActionResult } from "@application/hub/product-contracts/types"
import { readRecordIdentifier } from "@application/hub/read-record-identifier"

import { productActionError } from "../product-action-error"
import { requestProductJson } from "../request-product-json"
import type { WorkspaceRouteHandle } from "../workspace/types"

export const handle = { workspaceSection: "prototypes" } satisfies WorkspaceRouteHandle

interface EnsembleSessionLoaderData {
  session: EnsembleSession
  overview: EnsembleSessionsResponse
}

export async function clientLoader({
  request,
  params,
}: Pick<LoaderFunctionArgs, "request" | "params">): Promise<EnsembleSessionLoaderData> {
  const repositoryId = readRecordIdentifier(params.repositoryId, "repository")
  const sessionId = readRecordIdentifier(params.sessionId, "Ensemble session")
  const base = `/api/repositories/${repositoryId}/ensemble/sessions`
  const [session, overview] = await Promise.all([
    requestProductJson(request, `${base}/${sessionId}`, ensembleSessionSchema),
    requestProductJson(request, base, ensembleSessionsResponseSchema),
  ])
  return { session, overview }
}

export async function clientAction({
  request,
  params,
}: Pick<ActionFunctionArgs, "request" | "params">) {
  const repositoryId = readRecordIdentifier(params.repositoryId, "repository")
  const sessionId = readRecordIdentifier(params.sessionId, "Ensemble session")
  const base = `/api/repositories/${repositoryId}/ensemble/sessions/${sessionId}`
  const form = await request.formData()
  const intent = form.get("intent")
  const artifactValue = form.get("artifactId")
  const hashValue = form.get("contentHash")
  const artifactId = typeof artifactValue === "string" ? artifactValue : ""
  const contentHash = typeof hashValue === "string" ? hashValue : ""
  try {
    if (intent === "accept" || intent === "reject") {
      await requestProductJson(
        request,
        `${base}/proposals/${encodeURIComponent(artifactId)}/decision`,
        ensembleMutationSchema,
        { method: "POST", body: { decision: intent, contentHash } },
      )
      return data<ProductActionResult>({
        saved: true,
        notice: intent === "accept" ? "Proposal accepted." : "Proposal rejected.",
      })
    }
    if (intent === "merge") {
      await requestProductJson(request, `${base}/versions`, ensembleMutationSchema, {
        method: "POST",
        body: {},
      })
      return data<ProductActionResult>({
        saved: true,
        notice: "Version merged. Review it before approving.",
      })
    }
    if (intent === "approve") {
      await requestProductJson(
        request,
        `${base}/versions/${encodeURIComponent(artifactId)}/approval`,
        ensembleMutationSchema,
        { method: "POST", body: { contentHash } },
      )
      return data<ProductActionResult>({ saved: true, notice: "Version approved." })
    }
    return data<ProductActionResult>({ saved: false, error: "Unknown action." }, { status: 400 })
  } catch (error) {
    return productActionError(error)
  }
}

export default function EnsembleSessionRoute({
  loaderData,
}: {
  loaderData: EnsembleSessionLoaderData
}) {
  const fetcher = useFetcher<ProductActionResult>()
  const busy = fetcher.state !== "idle"
  const result = busy ? undefined : fetcher.data
  function submit(input: Record<string, string>) {
    void fetcher.submit(input, { method: "post" })
  }
  return (
    <EnsembleSessionPage
      session={loaderData.session}
      seats={loaderData.overview.seats}
      seatOrigin={loaderData.overview.seatOrigin}
      pending={busy}
      error={result?.saved === false ? result.error : null}
      onDecide={(artifact, decision) =>
        submit({ intent: decision, artifactId: artifact.id, contentHash: artifact.contentHash })
      }
      onMerge={() => submit({ intent: "merge" })}
      onApprove={(version) =>
        submit({ intent: "approve", artifactId: version.id, contentHash: version.contentHash })
      }
    />
  )
}
