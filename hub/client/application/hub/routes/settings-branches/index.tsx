import { useEffect, useRef, useState } from "react"
import { data, useFetcher } from "react-router"
import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  ShouldRevalidateFunctionArgs,
} from "react-router"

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

export async function clientLoader({ request }: Pick<LoaderFunctionArgs, "request">) {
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
  if (form.get("intent") === "check") {
    try {
      return data({ settings: await clientLoader({ request }) })
    } catch (error) {
      if (error instanceof ApiRequestError && [401, 403, 404].includes(error.status)) throw error
      if (error instanceof TypeError)
        return data(
          { saved: false, error: "Unable to check repository settings. Try again." },
          { status: 503 },
        )
      return productActionError(error)
    }
  }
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

export function shouldRevalidate({
  currentUrl,
  formAction,
  formMethod,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  // Proposals do not change the default branch; checks return their own validated settings.
  if (formMethod?.toUpperCase() === "POST" && formAction) {
    const action = new URL(formAction, currentUrl)
    if (action.pathname === currentUrl.pathname && action.search === currentUrl.search) return false
  }
  return defaultShouldRevalidate
}

export function meta() {
  return [{ title: "Branch exclusions - Replica Hub" }]
}

export default function SettingsBranches({
  loaderData,
}: {
  loaderData: Awaited<ReturnType<typeof clientLoader>>
}) {
  const repository = loaderData.repository.id
  const fetcher = useFetcher<{
    saved: boolean
    error?: string
    conflict?: boolean
    proposal?: BranchExclusionsProposal
  }>({ key: `branch-exclusions-proposal-${repository}` })
  const check = useFetcher<{
    settings?: Awaited<ReturnType<typeof clientLoader>>
    error?: string
  }>({ key: `branch-exclusions-check-${repository}` })
  const [checked, setChecked] = useState({
    source: loaderData,
    response: check.data,
    result: check.data,
  })
  // Keep the last validated configuration on failed checks, but not across a new route load.
  if (checked.source !== loaderData || checked.response !== check.data)
    setChecked({
      source: loaderData,
      response: check.data,
      result:
        checked.response !== check.data && check.data
          ? {
              ...check.data,
              settings:
                check.data.settings ??
                (checked.source === loaderData ? checked.result?.settings : undefined),
            }
          : undefined,
    })
  const settings = checked.result?.settings ?? loaderData
  const [loaded, setLoaded] = useState({ repository, revision: settings.revision })
  if (loaded.repository !== repository) setLoaded({ repository, revision: settings.revision })
  const stale = loaded.repository === repository && loaded.revision !== settings.revision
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
        repositoryName: settings.repository.nameWithOwner,
        prefixes: settings.prefixes,
        configuration: settings.configText,
        permissions: checked.result?.error
          ? {
              ...settings.permissions,
              state: "unknown",
              detail: checked.result.error,
            }
          : settings.permissions,
        workflow: settings.workflow,
      }}
      busy={busy}
      checking={check.state !== "idle"}
      stale={stale || fetcher.data?.conflict === true}
      error={!busy && !stale ? (fetcher.data?.error ?? null) : null}
      proposal={proposal}
      onReload={() => window.location.reload()}
      onCheck={() => {
        const form = new FormData()
        form.set("intent", "check")
        void check.submit(form, { method: "post" })
      }}
      onSubmit={(prefixes) => {
        if (pending.current || stale) return
        pending.current = true
        openedWindow.current = window.open("about:blank", "_blank")
        if (openedWindow.current) openedWindow.current.opener = null
        const form = new FormData()
        form.set("revision", settings.revision)
        prefixes.forEach((prefix) => form.append("prefix", prefix))
        void fetcher.submit(form, { method: "post" })
      }}
    />
  )
}
