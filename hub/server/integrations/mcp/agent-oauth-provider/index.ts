import {
  CustomOAuthError,
  InvalidClientMetadataError,
  InvalidClientError,
  InvalidGrantError,
  InvalidTokenError,
  TooManyRequestsError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js"
import type { OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js"

import { loopbackHosts, privateUseRedirectSchemes } from "./constants.ts"
import type { AgentOAuthService } from "./types.ts"

function clientInformation(client: { id: string; name: string; redirectUris: string[] }) {
  return {
    client_id: client.id,
    client_name: client.name,
    redirect_uris: client.redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  }
}

/** Adapts Hub's agent connections to the SDK's OAuth provider contract. */
export function agentOAuthProvider(service: AgentOAuthService): OAuthServerProvider {
  return {
    clientsStore: {
      getClient: async (id) => {
        if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined
        const client = await service.getClient(id)
        return client ? clientInformation(client) : undefined
      },
      // Agents run on people's machines and cannot keep a secret, so every client is
      // public and relies on PKCE.
      registerClient: async (metadata) => {
        const redirectUris = metadata.redirect_uris.map(String)
        if (redirectUris.length > 10 || redirectUris.some((uri) => Buffer.byteLength(uri) > 2048))
          throw new InvalidClientMetadataError(
            "Use at most 10 redirect URIs of up to 2048 bytes each.",
          )
        for (const uri of redirectUris) {
          const url = URL.canParse(uri) ? new URL(uri) : null
          const allowed =
            url &&
            !uri.includes("#") &&
            (url.protocol === "https:" ||
              (url.protocol === "http:" && loopbackHosts.has(url.hostname)) ||
              privateUseRedirectSchemes.has(url.protocol))
          if (!allowed)
            throw new CustomOAuthError(
              "invalid_redirect_uri",
              "Redirect URIs must use HTTPS, a loopback HTTP address, or a supported app scheme, without a fragment.",
            )
        }
        const client = {
          id: (metadata as { client_id?: string }).client_id ?? crypto.randomUUID(),
          name: (metadata.client_name ?? "Coding agent").slice(0, 200),
          redirectUris,
        }
        if (!(await service.registerClient(client)))
          throw new TooManyRequestsError("Hub has reached its agent registration limit.")
        return {
          ...clientInformation(client),
          client_id_issued_at: Math.floor(Date.now() / 1000),
        }
      },
    },
    async authorize(client, params, response) {
      const id = await service.startAuthorization({
        clientId: client.client_id,
        redirectUri: params.redirectUri,
        codeChallenge: params.codeChallenge,
        ...(params.state === undefined ? {} : { state: params.state }),
      })
      if (!id) throw new InvalidClientError("This agent registration expired. Register again.")
      response.redirect(302, `/agents/approve/${id}`)
    },
    async challengeForAuthorizationCode(client, code) {
      const challenge = await service.challenge(client.client_id, code)
      if (!challenge) throw new InvalidGrantError("The authorization code is invalid or expired.")
      return challenge
    },
    async exchangeAuthorizationCode(client, code, _verifier, redirectUri) {
      const tokens = await service.exchangeCode(client.client_id, code, redirectUri)
      if (!tokens) throw new InvalidGrantError("The authorization code is invalid or expired.")
      return tokens
    },
    async exchangeRefreshToken(client, refreshToken) {
      const tokens = await service.refresh(client.client_id, refreshToken)
      if (!tokens) throw new InvalidGrantError("The refresh token is invalid or expired.")
      return tokens
    },
    async verifyAccessToken(token) {
      const result = await service.verify(token)
      if (!result) throw new InvalidTokenError("The access token is invalid or expired.")
      const { connection } = result
      return {
        token,
        clientId: connection.clientId,
        scopes: [],
        expiresAt: Math.floor(connection.expiresAt.getTime() / 1000),
        extra: { result },
      }
    },
    async revokeToken(client, request) {
      await service.revokeToken(client.client_id, request.token)
    },
  }
}
