import { randomBytes } from "node:crypto"
import type { Response } from "express"

type FormField = "intent" | "continuation" | "grant" | "resume"

/** Sends a fixed self-submitting form so handoff values stay out of URLs. */
export function sendPrivatePreviewForm(
  response: Response,
  origin: string,
  path: string,
  fields: Partial<Record<FormField, string>>,
) {
  const nonce = randomBytes(18).toString("base64url")
  const inputs = Object.entries(fields)
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${value}">`)
    .join("\n")
  // Preserve the form POST's Origin without sending its value in a referrer.
  response.setHeader("Referrer-Policy", "origin")
  response.setHeader(
    "Content-Security-Policy",
    `default-src 'none'; script-src 'nonce-${nonce}'; form-action ${origin}; base-uri 'none'; frame-ancestors 'none'`,
  )
  // A form POST drops the fragment, so carry it on each step for the final redirect to inherit.
  return response.type("html")
    .send(`<!doctype html><meta charset="utf-8"><title>Open private prototype</title>
<form method="post" action="${origin}${path}">
${inputs}
</form>
<noscript>JavaScript is required to open this private prototype.</noscript>
<script nonce="${nonce}">const form = document.forms[0]; form.action += location.hash; form.submit()</script>`)
}
