import { expect, it } from "vitest"

import { redact } from "./index.ts"

it("removes credentials and keeps the error text that classifies a failure", () => {
  const output = [
    'Error: Failed to load state: Get "https://state.blob.core.windows.net/terraform/hub/app.tfstate?comp=lease&sig=Zm9vYmFyU2lnbmF0dXJl&se=2026": EOF',
    "Authorization: Bearer eyJhbGciOiJSUzI1NiJ9.eyJvaWQiOiIwMDAifQ.c2lnbmF0dXJl",
    "postgresql://replica_runtime:Sup3rS3cretPassw0rd@hub-postgres.example/replica",
    "AccountKey=dGhpc2lzYWtleXRoYXRpc2xvbmc=; password: 'hunter22'",
    "generated value kQ9vX2mT8rL4nB7cZ1yW6eH3jU5pS0aD",
    `image registry.azurecr.io/hub@sha256:${"a".repeat(64)}`,
  ].join("\n")

  const saved = redact(output)

  for (const secret of ["Zm9vYmFyU2lnbmF0dXJl", "eyJhbGciOiJSUzI1NiJ9", "Sup3rS3cretPassw0rd", "dGhpc2lzYWtleXRoYXRpc2xvbmc", "hunter22", "kQ9vX2mT8rL4nB7cZ1yW6eH3jU5pS0aD"])
    expect(saved).not.toContain(secret)
  expect(saved).toContain("?comp=lease&sig=[redacted]")
  expect(saved).toContain(": EOF")
  expect(saved).toContain("hub-postgres.example/replica")
  expect(saved).toContain(`sha256:${"a".repeat(64)}`)
})
