import { z } from "zod"

import { githubLoginPattern } from "../../../utils/github-login-pattern/index.ts"
import { encryptAuthenticationValue } from "../encrypt-authentication-value/index.ts"

const loginSchema = z.string().regex(githubLoginPattern)

export function createGitHubRepositoryDenialNotice(login: string, key: Buffer) {
  const expiresAt = new Date(Date.now() + 10 * 60 * 1_000)
  const value = encryptAuthenticationValue(
    JSON.stringify({
      purpose: "github_repository_access_denial",
      login: loginSchema.parse(login),
      expiresAt: expiresAt.getTime(),
    }),
    key,
  )
  return { expiresAt, value }
}
