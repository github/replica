import { randomBytes } from "node:crypto"
import type { Response } from "express"

import { maximumResumeTokenLength } from "../../../domains/private-preview/types.ts"
import type { PrivatePreviewAddress } from "../../../utils/private-preview-address/index.ts"

// The reader answers a begin or renewal at once; a frame that loads without answering failed.
const readerReplyGrace = 3_000
const readerReplyLimit = 20_000

// Keeps a value from closing the inline script when it is written into the page.
function scriptValue(value: unknown) {
  return JSON.stringify(value).replaceAll("<", "\\u003c")
}

/**
 * Renders the Hub shell that the Build page frames. It first opens the Build directly, so a
 * reader session this browser already holds is reused. Only when the reader asks for a launch does
 * it fetch a launch intent from Hub, start the reader handoff, and ask Hub for the grant. It runs
 * that launch at most once and never shows prototype content itself.
 */
export function renderInlineLaunch(
  response: Response,
  { hubOrigin, readerOrigin }: { hubOrigin: string; readerOrigin: string },
  address: PrivatePreviewAddress,
  {
    intentPath,
    grantPath,
    reuse,
    page,
  }: { intentPath: string; grantPath: string; reuse: string; page?: string },
) {
  const nonce = randomBytes(18).toString("base64url")
  // The Origin header on each form POST must name Hub without revealing the shell URL.
  response.setHeader("Referrer-Policy", "origin")
  response.removeHeader("X-Frame-Options")
  response.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'none'",
      `script-src 'nonce-${nonce}'`,
      `style-src 'nonce-${nonce}'`,
      "connect-src 'self'",
      `frame-src ${readerOrigin}`,
      `form-action ${readerOrigin}`,
      "base-uri 'none'",
      `frame-ancestors ${hubOrigin}`,
    ].join("; "),
  )
  return response.type("html")
    .send(`<!doctype html><meta charset="utf-8"><title>Private prototype</title>
<style nonce="${nonce}">html,body{height:100%;margin:0}iframe{display:block;width:100%;height:100%;border:0}iframe[hidden]{display:none}p{margin:1rem;font:0.875rem system-ui,sans-serif}</style>
<p id="status" role="status" hidden></p>
<iframe name="prototype" title="Prototype" sandbox="allow-downloads allow-forms allow-modals allow-popups allow-same-origin allow-scripts"></iframe>
<form hidden method="post" target="prototype" action="${readerOrigin}${address.begin}"><input type="hidden" name="intent"></form>
<form hidden method="post" target="prototype" action="${readerOrigin}${address.exchange}"><input type="hidden" name="grant"><input type="hidden" name="page"><input type="hidden" name="resume"></form>
<script nonce="${nonce}">
  const frame = document.querySelector("iframe");
  const [begin, exchange] = document.forms;
  const status = document.getElementById("status");
  let page = ${scriptValue(page ?? "")};
  let pending = false;
  let launched = false;
  let awaiting = null;
  let grace = null;
  // Until the reused page answers, a reader error that cannot be framed would leave the frame blank.
  let reusing = true;
  function settle() {
    clearTimeout(awaiting);
    clearTimeout(grace);
    awaiting = grace = null;
  }
  function fail(message) {
    settle();
    frame.hidden = true;
    status.textContent = message;
    status.hidden = false;
  }
  function expectReply() {
    settle();
    awaiting = setTimeout(() => fail("This prototype did not open. Open it in a new tab."), ${readerReplyLimit});
  }
  // Review bridge messages pass through unchanged between exact origins; the Build page validates them.
  function bridgeMessage(data) {
    return data !== null && typeof data === "object" && !Array.isArray(data) &&
      typeof data.type === "string" && data.type.startsWith("replica:bridge:");
  }
  // Runs the full launch once. A second request means the launch itself did not open the Build.
  async function launch() {
    launched = true;
    pending = true;
    try {
      const response = await fetch(${scriptValue(intentPath)}, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ start: "inline" }),
      });
      if (response.status === 401) return fail("Sign in to Hub again, then reload this page.");
      if (response.status === 404) return fail("This prototype cannot open here. Open it in a new tab.");
      if (response.status === 409) return fail("This Build does not support private previews. Open it in a new tab.");
      if (!response.ok) throw new Error("unavailable");
      const { intent } = await response.json();
      if (typeof intent !== "string" || intent.length > 768 || !/^[A-Za-z0-9_.-]+$/.test(intent))
        throw new Error("unavailable");
      begin.elements.intent.value = intent;
      expectReply();
      begin.submit();
      begin.elements.intent.value = "";
    } catch {
      fail("Private preview is temporarily unavailable. Open it in a new tab or try again.");
    } finally {
      pending = false;
    }
  }
  frame.addEventListener("load", () => {
    if (reusing && !grace)
      grace = setTimeout(() => fail("This prototype did not open. Open it in a new tab."), ${readerReplyGrace});
    if (awaiting && !grace)
      grace = setTimeout(() => fail("This prototype did not open. Open it in a new tab."), ${readerReplyGrace});
    // Each new reader document must answer a fresh readiness request before Hub trusts it.
    if (parent !== window) parent.postMessage({ type: "replica:inline:frame-loaded" }, ${scriptValue(hubOrigin)});
  });
  addEventListener("message", async (event) => {
    if (event.source === parent && parent !== window && event.origin === ${scriptValue(hubOrigin)}) {
      if (bridgeMessage(event.data) && frame.contentWindow)
        frame.contentWindow.postMessage(event.data, ${scriptValue(readerOrigin)});
      return;
    }
    if (event.origin !== ${scriptValue(readerOrigin)} || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (bridgeMessage(data)) {
      // The reused page runs the review bridge, so it opened.
      if (reusing) {
        reusing = false;
        settle();
      }
      if (parent !== window) parent.postMessage(data, ${scriptValue(hubOrigin)});
      return;
    }
    if (pending) return;
    if (data !== null && typeof data === "object" && data.launch === "required") {
      if (launched) return fail("This prototype did not open. Open it in a new tab.");
      reusing = false;
      settle();
      return launch();
    }
    const name = data && typeof data.continuation === "string" ? "continuation"
      : data && typeof data.resume === "string" ? "resume" : null;
    if (!name || data[name].length > ${maximumResumeTokenLength} || !/^[A-Za-z0-9_.-]+$/.test(data[name])) return;
    settle();
    pending = true;
    try {
      const response = await fetch(${scriptValue(grantPath)}, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ [name]: data[name] }),
      });
      if (response.status === 401) return fail("Sign in to Hub again, then reload this page.");
      if (!response.ok) throw new Error("unavailable");
      const { grant } = await response.json();
      if (typeof grant !== "string") throw new Error("unavailable");
      exchange.elements.grant.value = grant;
      // Only the first launch opens a requested route; a renewal keeps its signed route.
      exchange.elements.page.disabled = name !== "continuation" || !page;
      exchange.elements.page.value = page;
      // Hub keeps a renewal's signed route out of the reader cookie, so it returns with the grant.
      exchange.elements.resume.disabled = name !== "resume";
      exchange.elements.resume.value = name === "resume" ? data.resume : "";
      exchange.submit();
      exchange.elements.grant.value = "";
      exchange.elements.resume.value = "";
      page = "";
    } catch {
      fail("This prototype cannot open here. Open it in a new tab.");
    } finally {
      pending = false;
    }
  });
  // Reuse this browser's reader session for the Build when it belongs to this Hub session.
  awaiting = setTimeout(() => fail("This prototype did not open. Open it in a new tab."), ${readerReplyLimit});
  frame.src = ${scriptValue(`${readerOrigin}${address.reuse}?state=${encodeURIComponent(reuse)}`)};
</script>`)
}
