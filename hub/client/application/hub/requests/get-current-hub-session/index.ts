import { currentHubSessionSchema } from "@application/hub/administrator-contracts"

import { ApiContractError } from "../api-contract-error"
import { ApiRequestError } from "../api-request-error"
import { requestJson } from "../request-json"
import { signedOutSchema } from "./constants"

export async function getCurrentHubSession(request: Request) {
  try {
    return await requestJson(new URL("/api/auth/session", request.url), currentHubSessionSchema, {
      signal: request.signal,
    })
  } catch (error) {
    // Hub reports an ended session as { authenticated: false }; any other 401 is not a sign-in answer.
    if (
      error instanceof ApiContractError &&
      error.status === 401 &&
      signedOutSchema.safeParse(error.body).success
    ) {
      throw new ApiRequestError(401, "Sign in to continue.")
    }
    throw error
  }
}
