import type { z } from "zod"

import { apiErrorSchema } from "@application/hub/contracts"

import { ApiContractError } from "../api-contract-error"
import { ApiRequestError } from "../api-request-error"

interface JsonRequestInit extends Omit<RequestInit, "body"> {
  body?: string
}

export async function requestJson<T>(
  url: URL,
  schema: z.ZodType<T>,
  init: JsonRequestInit = {},
): Promise<T> {
  init.signal?.throwIfAborted()

  const headers = new Headers(init.headers)
  headers.set("Accept", "application/json")
  if (init.body !== undefined) headers.set("Content-Type", "application/json")
  let response: Response
  try {
    response = await fetch(url, {
      ...init,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    })
  } catch (error) {
    init.signal?.throwIfAborted()
    if (error instanceof TypeError) {
      throw new ApiRequestError(0, "Unable to reach the Hub API.")
    }
    throw error
  }

  let payload: unknown
  if (response.status === 204) {
    payload = undefined
  } else {
    try {
      payload = await response.json()
    } catch (error) {
      if (error instanceof SyntaxError) {
        // An unstructured failure may come from a proxy, so callers must not read it as a Hub
        // decision such as signed out or denied.
        if (!response.ok)
          throw new ApiContractError(
            `The Hub API request failed (HTTP ${response.status}).`,
            response.status,
          )
        throw new ApiContractError("The API returned invalid JSON.", response.status)
      }
      throw error
    }
  }

  if (!response.ok) {
    const result = apiErrorSchema.safeParse(payload)
    if (!result.success) {
      throw new ApiContractError(
        "The API returned an invalid error response.",
        response.status,
        payload,
      )
    }
    throw new ApiRequestError(response.status, result.data.error, payload)
  }

  const result = schema.safeParse(payload)
  if (!result.success) {
    throw new ApiContractError("The API returned data in an unexpected shape.", response.status)
  }
  return result.data
}
