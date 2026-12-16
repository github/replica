import { data, useFetcher, useLocation, useOutletContext } from "react-router"
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router"

import { PrototypePublishingPage } from "@pages/prototype-publishing-page"
import type { WorkspaceResponse } from "@application/hub/contracts/types"
import {
  productMutationResponseSchema,
  productPrototypePublishingInputSchema,
  productPrototypePublishingSchema,
} from "@application/hub/product-contracts"
import type {
  ProductActionResult,
  ProductPrototypePublishing,
} from "@application/hub/product-contracts/types"
import { FormBoundary } from "@application/hub/form-boundary"
import { prototypePublishingData } from "@application/hub/view-models/prototype-publishing-data"

import { productActionError } from "../product-action-error"
import { requestProductJson } from "../request-product-json"

import type { WorkspaceRouteHandle } from "../workspace/types"

const settingsPath = "/api/settings/prototype-publishing"

export const handle = {
  workspaceSection: "publishing",
  independentOfRepositoryNavigation: true,
} satisfies WorkspaceRouteHandle

export function clientLoader({ request }: Pick<LoaderFunctionArgs, "request">) {
  return requestProductJson(request, settingsPath, productPrototypePublishingSchema)
}

export async function clientAction({ request }: Pick<ActionFunctionArgs, "request">) {
  if (request.method.toUpperCase() !== "POST") {
    return data<ProductActionResult>(
      { saved: false, error: "Method not allowed." },
      { status: 405 },
    )
  }
  const form = await request.formData()
  const repositoryId = form.get("repositoryId")
  const input = productPrototypePublishingInputSchema.safeParse({
    enabled: form.get("enabled") === "true" ? true : form.get("enabled") === "false" ? false : null,
  })
  if (typeof repositoryId !== "string" || !repositoryId || !input.success) {
    return data<ProductActionResult>(
      { saved: false, error: "Choose a repository and turn publishing on or off." },
      { status: 422 },
    )
  }
  try {
    const response = await requestProductJson(
      request,
      `${settingsPath}/${encodeURIComponent(repositoryId)}`,
      productMutationResponseSchema,
      { method: "PATCH", body: input.data },
    )
    return data<ProductActionResult>({ saved: true, notice: response.notice })
  } catch (error) {
    return productActionError(error)
  }
}

export function meta({ loaderData }: { loaderData?: ProductPrototypePublishing }) {
  return [{ title: loaderData ? "Prototype publishing - Replica Hub" : "Replica Hub" }]
}

export default function SettingsPrototypePublishing({
  loaderData,
}: {
  loaderData: ProductPrototypePublishing
}) {
  const workspace = useOutletContext<WorkspaceResponse>()
  const location = useLocation()
  const fetcher = useFetcher<ProductActionResult>()
  const busy = fetcher.state !== "idle"
  const result = busy ? undefined : fetcher.data
  const pending = busy ? fetcher.formData : undefined
  const pageData = prototypePublishingData(
    workspace,
    loaderData,
    new URLSearchParams(location.search),
  )
  // Show the requested position while the change is saved and the list reloads.
  if (pending && pageData.state === "ready") {
    const repositoryId = pending.get("repositoryId")
    pageData.repositories = pageData.repositories.map((repository) =>
      repository.id === repositoryId
        ? { ...repository, enabled: pending.get("enabled") === "true" }
        : repository,
    )
  }
  function toggle(repositoryId: string, enabled: boolean) {
    void fetcher.submit({ repositoryId, enabled: String(enabled) }, { method: "post" })
  }
  return (
    <FormBoundary
      busy={busy}
      error={result?.saved === false ? result.error : null}
      notice={result?.saved ? result.notice : null}
      onSubmit={(input) => {
        void fetcher.submit(input, { method: "post" })
      }}
    >
      <PrototypePublishingPage data={pageData} busy={busy} onToggle={toggle} />
    </FormBoundary>
  )
}
