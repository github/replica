import { data, redirect, useFetcher } from "react-router"
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router"

import { EnsembleSessionsPage } from "@pages/ensemble-sessions-page"
import {
  ensembleCreatedSchema,
  ensembleSessionsResponseSchema,
} from "@utils/ensemble-session/schemas"
import type { EnsembleSessionsResponse } from "@utils/ensemble-session/types"
import type { ProductActionResult } from "@application/hub/product-contracts/types"
import { readRecordIdentifier } from "@application/hub/read-record-identifier"
import { ApiRequestError } from "@application/hub/requests/api-request-error"

import { productActionError } from "../product-action-error"
import { requestProductJson } from "../request-product-json"
import type { WorkspaceRouteHandle } from "../workspace/types"

export const handle = { workspaceSection: "prototypes" } satisfies WorkspaceRouteHandle

// Scripted seats build this onboarding brief regardless of input; it is the demo starting point.
const demoBriefs = [
  {
    label: "Onboarding for a developer connecting their first repository",
    brief:
      "Improve onboarding for a developer connecting their first GitHub repository. Make the requested permissions understandable, show setup progress, and make the next action obvious.",
  },
]

interface EnsembleLoaderData {
  repositoryId: string
  overview: EnsembleSessionsResponse | null
}

export async function clientLoader({
  request,
  params,
}: Pick<LoaderFunctionArgs, "request" | "params">): Promise<EnsembleLoaderData> {
  const repositoryId = readRecordIdentifier(params.repositoryId, "repository")
  try {
    const overview = await requestProductJson(
      request,
      `/api/repositories/${repositoryId}/ensemble/sessions`,
      ensembleSessionsResponseSchema,
    )
    return { repositoryId, overview }
  } catch (error) {
    // A Hub without Ensemble has no such route.
    if (error instanceof ApiRequestError && error.status === 404) {
      return { repositoryId, overview: null }
    }
    throw error
  }
}

export async function clientAction({
  request,
  params,
}: Pick<ActionFunctionArgs, "request" | "params">) {
  const repositoryId = readRecordIdentifier(params.repositoryId, "repository")
  const form = await request.formData()
  const title = form.get("title")
  const brief = form.get("brief")
  if (typeof title !== "string" || typeof brief !== "string") {
    return data<ProductActionResult>(
      { saved: false, error: "Enter a title and a brief." },
      { status: 422 },
    )
  }
  try {
    const created = await requestProductJson(
      request,
      `/api/repositories/${repositoryId}/ensemble/sessions`,
      ensembleCreatedSchema,
      { method: "POST", body: { title, brief } },
    )
    return redirect(`/repositories/${repositoryId}/ensemble/${created.id}`)
  } catch (error) {
    return productActionError(error)
  }
}

export default function EnsembleRoute({ loaderData }: { loaderData: EnsembleLoaderData }) {
  const fetcher = useFetcher<ProductActionResult>()
  const busy = fetcher.state !== "idle"
  const result = busy ? undefined : fetcher.data
  return (
    <EnsembleSessionsPage
      overview={loaderData.overview}
      sessionHref={(sessionId) => `/repositories/${loaderData.repositoryId}/ensemble/${sessionId}`}
      pending={busy}
      error={result?.saved === false ? result.error : null}
      suggestions={demoBriefs}
      onCreate={(input) => {
        void fetcher.submit(input, { method: "post" })
      }}
    />
  )
}
