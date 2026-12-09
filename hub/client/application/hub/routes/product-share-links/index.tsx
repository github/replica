import { useState } from "react"
import { data, useFetcher, useLocation, useOutletContext } from "react-router"
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router"

import { ShareLinksIndexPage } from "@pages/share-links-index-page"
import { useControlQuery } from "@hooks/use-prototype-control-query"
import { useShareControlSettings } from "@hooks/use-prototype-share-control-settings"
import { useShareFullScreenPreview } from "@hooks/use-share-full-screen-preview"
import type { WorkspaceResponse } from "@application/hub/contracts/types"
import {
  productLinkCreatedResponseSchema,
  productMutationResponseSchema,
  productShareIdSchema,
  productShareInputSchema,
  productSharePasswordInputSchema,
  productSharingResponseSchema,
} from "@application/hub/product-contracts"
import type {
  ProductActionResult,
  ProductSharingResponse,
} from "@application/hub/product-contracts/types"
import { readRecordIdentifier } from "@application/hub/read-record-identifier"
import { ApiRequestError } from "@application/hub/requests/api-request-error"
import { getPrototype } from "@application/hub/requests/get-prototype"
import { readRouteQuery } from "@application/hub/read-route-query"
import { FormBoundary } from "@application/hub/form-boundary"
import { useRevalidateWhile } from "@application/hub/use-revalidate-while"
import { productShareLinksData } from "@application/hub/view-models/product-share-links-data"

import { productActionError } from "../product-action-error"
import { requestProductJson } from "../request-product-json"

import type { WorkspaceRouteHandle } from "../workspace/types"

export const handle = { workspaceSection: "prototypes" } satisfies WorkspaceRouteHandle

const exportStatusRefreshInterval = 5_000

type ShareLinksLoaderData = ProductSharingResponse & {
  publicLinksUnavailable?: "disabled" | "forbidden" | "unavailable"
}

export async function clientLoader({
  request,
  params,
}: Pick<LoaderFunctionArgs, "request" | "params">): Promise<ShareLinksLoaderData> {
  const repositoryId = readRecordIdentifier(params.repositoryId, "repository")
  const prototypeId = readRecordIdentifier(params.prototypeId, "prototype")
  const build = readRouteQuery(request).build
  try {
    return await requestProductJson(
      request,
      `/api/repositories/${repositoryId}/prototypes/${prototypeId}/share-links${build ? `?build=${build}` : ""}`,
      productSharingResponseSchema,
    )
  } catch (error) {
    if (!(error instanceof ApiRequestError) || ![403, 404].includes(error.status)) throw error
    // Public links need write access and enabled sharing; the internal link only needs to view.
    return {
      resource: await getPrototype(request, repositoryId, prototypeId),
      links: [],
      enabled: false,
      canManage: false,
      expirationOptions: [],
      // A 404 also covers Hubs that don't offer public links at all.
      publicLinksUnavailable:
        error.status === 404
          ? "unavailable"
          : typeof error.body === "object" &&
              error.body !== null &&
              "code" in error.body &&
              error.body.code === "public_sharing_disabled"
            ? "disabled"
            : "forbidden",
    }
  }
}

export async function clientAction({
  request,
  params,
}: Pick<ActionFunctionArgs, "request" | "params">) {
  if (request.method.toUpperCase() !== "POST") {
    return data<ProductActionResult>(
      { saved: false, error: "Method not allowed." },
      { status: 405 },
    )
  }
  const repositoryId = readRecordIdentifier(params.repositoryId, "repository")
  const prototypeId = readRecordIdentifier(params.prototypeId, "prototype")
  const base = `/repositories/${repositoryId}/prototypes/${prototypeId}/share-links`
  const form = await request.formData()
  const actionValue = form.get("_action")
  const action = typeof actionValue === "string" ? actionValue.split("?")[0] : null
  try {
    if (action === base && !form.has("_method")) {
      const password = form.get("share_link[password]")
      const parsed = productShareInputSchema.safeParse({
        label: form.get("share_link[label]"),
        expiration: form.get("share_link[expiration]"),
        buildNumber: Number(form.get("share_link[build_number]")),
        ...(typeof password === "string" && password ? { password } : {}),
      })
      if (!parsed.success) {
        return data<ProductActionResult>(
          { saved: false, error: parsed.error.issues.map(({ message }) => message).join(" ") },
          { status: 422 },
        )
      }
      const response = await requestProductJson(
        request,
        `/api${base}`,
        productLinkCreatedResponseSchema,
        { method: "POST", body: parsed.data },
      )
      return data<ProductActionResult>({ saved: true, notice: response.notice })
    }
    if (action?.startsWith(`${base}/`) && form.get("_method") === "delete") {
      const shareId = productShareIdSchema.safeParse(action.slice(base.length + 1))
      if (shareId.success) {
        const response = await requestProductJson(
          request,
          `/api${base}/${shareId.data}`,
          productMutationResponseSchema,
          { method: "DELETE" },
        )
        return data<ProductActionResult>({ saved: true, notice: response.notice })
      }
    }
    if (action?.startsWith(`${base}/`) && form.get("_method") === "patch") {
      const shareId = productShareIdSchema.safeParse(action.slice(base.length + 1))
      const parsed = productSharePasswordInputSchema.safeParse({
        password:
          form.get("share_link[password_action]") === "remove"
            ? null
            : form.get("share_link[password]"),
      })
      if (shareId.success && !parsed.success) {
        return data<ProductActionResult>(
          { saved: false, error: parsed.error.issues.map(({ message }) => message).join(" ") },
          { status: 422 },
        )
      }
      if (shareId.success && parsed.success) {
        const response = await requestProductJson(
          request,
          `/api${base}/${shareId.data}`,
          productMutationResponseSchema,
          { method: "PATCH", body: parsed.data },
        )
        return data<ProductActionResult>({ saved: true, notice: response.notice })
      }
    }
    return data<ProductActionResult>(
      { saved: false, error: "This share-link action is not connected." },
      { status: 400 },
    )
  } catch (error) {
    return productActionError(error)
  }
}

export function meta({ loaderData }: { loaderData?: ShareLinksLoaderData }) {
  return [
    {
      title: loaderData
        ? `${loaderData.resource.prototype.name} share links - Replica Hub`
        : "Replica Hub",
    },
  ]
}

export default function ProductShareLinks({ loaderData }: { loaderData: ShareLinksLoaderData }) {
  const workspace = useOutletContext<WorkspaceResponse>()
  const location = useLocation()
  const fetcher = useFetcher<ProductActionResult>()
  const previewPreference = useShareFullScreenPreview()
  const controls = useControlQuery()
  const pageData = productShareLinksData(
    workspace,
    loaderData,
    new URLSearchParams(location.search),
    window.location.origin,
  )
  const controlSettings = useShareControlSettings(pageData.controlSettingsIdentity, controls.values)
  const busy = fetcher.state !== "idle"
  const result = busy ? undefined : fetcher.data
  // Each saved link or password gets a fresh generated password; failures keep the draft.
  const [passwordDraft, setPasswordDraft] = useState({ result: fetcher.data, key: 0 })
  if (passwordDraft.result !== fetcher.data) {
    setPasswordDraft({
      result: fetcher.data,
      key: fetcher.data?.saved ? passwordDraft.key + 1 : passwordDraft.key,
    })
  }
  // Export links settle in a worker, so reload while any is still changing.
  useRevalidateWhile(
    !busy &&
      loaderData.links.some(({ exportStatus }) =>
        ["pending", "updating", "revoking"].includes(exportStatus ?? ""),
      ),
    exportStatusRefreshInterval,
  )
  return (
    <FormBoundary
      busy={busy}
      error={result?.saved === false ? result.error : null}
      notice={result?.saved ? result.notice : null}
      onSubmit={(input) => {
        void fetcher.submit(input, { method: "post" })
      }}
    >
      <ShareLinksIndexPage
        busy={busy}
        passwordDraftKey={passwordDraft.key}
        previewPreference={previewPreference}
        sourceControlQuery={controls.query}
        controlSettings={{
          ...controlSettings,
          error: controlSettings.error || controls.notice,
        }}
        data={pageData}
      />
    </FormBoundary>
  )
}
