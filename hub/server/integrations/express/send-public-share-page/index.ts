import type { Response } from "express"

const pageStyle =
  "body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;color:#1f2328;background:#f6f8fa}" +
  "main{max-width:24rem;padding:2rem;background:#fff;border:1px solid #d1d9e0;border-radius:12px}" +
  "h1{margin:0 0 .5rem;font-size:1.25rem}p{margin:0 0 1rem}label{display:block;font-weight:600}" +
  "input{box-sizing:border-box;width:100%;margin:.25rem 0 1rem;padding:.5rem;font:inherit}" +
  "button{padding:.5rem 1rem;font:inherit}[role=alert]{color:#d1242f}" +
  "@media (prefers-color-scheme:dark){body{color:#f0f6fc;background:#0d1117}main{background:#151b23;border-color:#3d444d}[role=alert]{color:#ff7b72}}"
const pagePolicy = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
].join("; ")

type Page =
  | { kind: "unavailable" }
  /** A copied mount address opened without its share cookie. `linkPrefix` is the share origin's /s/ path. */
  | { kind: "share-link-only"; linkPrefix: string }
  /** An active share whose owner has not set the password every public share now requires. */
  | { kind: "password-not-set" }
  | { kind: "password"; action: string; error?: "incorrect" | "throttled" | "busy" }

/** Sends one of the public reader's own pages. None of them include share or Hub details. */
export function sendPublicSharePage(response: Response, status: number, page: Page) {
  let content: string
  if (page.kind === "unavailable") {
    content =
      "<h1>This shared prototype isn't available</h1>" +
      "<p>The link may have expired or been turned off. Ask the person who shared it for a new link.</p>"
  } else if (page.kind === "password-not-set") {
    content =
      "<h1>This link needs a password</h1>" +
      "<p>This link needs a password set by its owner before it can open. Ask the person who shared it to add a password and send it to you.</p>"
  } else if (page.kind === "share-link-only") {
    content =
      "<h1>Open this prototype from its share link</h1>" +
      `<p>This page only opens from its share link. Use the link you were sent (it starts with <code>${page.linkPrefix}</code>), or ask the person who shared it.</p>`
  } else {
    const message =
      page.error === "incorrect"
        ? '<p role="alert">That password isn\'t correct.</p>'
        : page.error === "throttled"
          ? '<p role="alert">Too many attempts. Wait 10 minutes and try again, or ask the person who shared it for the password.</p>'
          : page.error === "busy"
            ? '<p role="alert">This page is busy. Try again in a moment.</p>'
            : ""
    content =
      "<h1>Enter the password</h1><p>This shared prototype is password protected.</p>" +
      message +
      `<form method="post" action="${page.action}">` +
      '<label for="password">Password</label>' +
      '<input id="password" name="password" type="password" autocomplete="current-password" required maxlength="256" autofocus>' +
      '<button type="submit">Open prototype</button></form>'
  }
  response.setHeader("Content-Security-Policy", pagePolicy)
  // Browsers send Origin: null for a form posted under no-referrer, which fails the origin check.
  if (page.kind === "password") response.setHeader("Referrer-Policy", "same-origin")
  response.setHeader("Cache-Control", "no-store")
  return response
    .status(status)
    .type("html")
    .send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Shared prototype</title><style>${pageStyle}</style></head><body><main>${content}</main></body></html>`,
    )
}
