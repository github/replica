import { useEffect, useRef, useState } from "react"
import { data, useFetcher, useRevalidator } from "react-router"
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router"

import {
  branchExclusionsProposalSchema,
  branchExclusionsResponseSchema,
} from "@application/hub/branch-exclusions-contracts"
import { recordIdentifierSchema } from "@application/hub/contracts"
import { ApiRequestError } from "@application/hub/requests/api-request-error"
import { ApiContractError } from "@application/hub/requests/api-contract-error"
import { BranchExclusionsSettingsPage } from "@pages/branch-exclusions-settings-page"
import type { BranchExclusionsProposal } from "@pages/branch-exclusions-settings-page/types"

import { requestProductJson } from "../request-product-json"
import { productActionError } from "../product-action-error"
import type { WorkspaceRouteHandle } from "../workspace/types"

export const handle = { workspaceSection: "branches" } satisfies WorkspaceRouteHandle

function repositoryId(request: Request) {
  const parsed = recordIdentifierSchema.safeParse(
    new URL(request.url).searchParams.get("repositoryId"),
  )
  if (!parsed.success) throw new Response("Choose a repository.", { status: 400 })
  return parsed.data.toLowerCase()
}

export async function clientLoader({ request }: LoaderFunctionArgs) {
  const id = repositoryId(request)
  const result = await requestProductJson(
    request,
    `/api/repositories/${id}/branch-exclusions`,
    branchExclusionsResponseSchema,
  )
  if (result.repository.id !== id)
    throw new Response("This repository is not available.", { status: 404 })
  return result
}

export async function clientAction({ request }: ActionFunctionArgs) {
  if (request.method.toUpperCase() !== "POST")
    return data({ saved: false, error: "Method not allowed." }, { status: 405 })
  const id = repositoryId(request)
  const form = await request.formData()
  const prefixes = form.getAll("prefix")
  const revision = form.get("revision")
  if (prefixes.some((prefix) => typeof prefix !== "string") || typeof revision !== "string")
    return data({ saved: false, error: "Enter valid branch prefixes." }, { status: 422 })
  try {
    const proposal = await requestProductJson(
      request,
      `/api/repositories/${id}/branch-exclusions`,
      branchExclusionsProposalSchema,
      { method: "POST", body: { prefixes, revision } },
    )
    return data({ saved: proposal.state === "created", proposal })
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 409)
      return data({ saved: false, error: error.message, conflict: true }, { status: 409 })
    if (error instanceof ApiRequestError && error.status >= 400 && error.status < 500)
      return productActionError(error)
    if (
      error instanceof ApiRequestError ||
      error instanceof ApiContractError ||
      error instanceof TypeError
    )
      return data({
        saved: false,
        proposal: {
          state: "uncertain" as const,
          message:
            "Hub could not confirm the result. Check GitHub for a proposal branch or pull request before trying again.",
        },
      })
    throw error
  }
}

export function meta() {
  return [{ title: "Branch exclusions - Replica Hub" }]
}

export default function SettingsBranches({
  loaderData,
}: {
  loaderData: Awaited<ReturnType<typeof clientLoader>>
}) {
  const fetcher = useFetcher<{
    saved: boolean
    error?: string
    conflict?: boolean
    proposal?: BranchExclusionsProposal
  }>()
  const revalidator = useRevalidator()
  const repository = loaderData.repository.id
  const [loaded, setLoaded] = useState({ repository, revision: loaderData.revision })
  if (loaded.repository !== repository) setLoaded({ repository, revision: loaderData.revision })
  const stale = loaded.repository === repository && loaded.revision !== loaderData.revision
  const pending = useRef(false)
  const openedWindow = useRef<Window | null>(null)
  useEffect(
    () => () => {
      openedWindow.current?.close()
      openedWindow.current = null
      pending.current = false
    },
    [repository],
  )
  const busy = fetcher.state !== "idle"
  const proposal = !busy ? (fetcher.data?.proposal ?? null) : null
  useEffect(() => {
    if (busy || !pending.current || !fetcher.data) return
    pending.current = false
    const target = openedWindow.current
    openedWindow.current = null
    const url = fetcher.data.proposal?.pullRequestUrl
    if (url && target && !target.closed) target.location.replace(url)
    else target?.close()
  }, [busy, fetcher.data])

  return (
    <BranchExclusionsSettingsPage
      key={repository}
      data={{
        repositoryName: loaderData.repository.nameWithOwner,
        prefixes: loaderData.prefixes,
        configuration: loaderData.configText,
        permissions: loaderData.permissions,
        workflow: loaderData.workflow,
      }}
      busy={busy}
      checking={revalidator.state !== "idle"}
      stale={stale || fetcher.data?.conflict === true}
      error={!busy && !stale ? (fetcher.data?.error ?? null) : null}
      proposal={proposal}
      onReload={() => window.location.reload()}
      onCheck={() => void revalidator.revalidate()}
      onSubmit={(prefixes) => {
        if (pending.current || stale) return
        pending.current = true
        openedWindow.current = window.open("about:blank", "_blank")
        if (openedWindow.current) openedWindow.current.opener = null
        const form = new FormData()
        form.set("revision", loaderData.revision)
        prefixes.forEach((prefix) => form.append("prefix", prefix))
        void fetcher.submit(form, { method: "post" })
      }}
    />
  )
}
