import type { ScriptedEdit } from "./types.ts"

export const scriptedBaselineHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Connect a repository</title>
<style>
body { font-family: system-ui, sans-serif; margin: 0; padding: 32px; color: #1f2328; background: #ffffff; }
main { max-width: 560px; margin: 0 auto; }
h1 { font-size: 20px; margin: 0 0 8px; }
h2 { font-size: 16px; margin: 24px 0 8px; }
p, li { font-size: 14px; line-height: 1.5; }
ol, ul { padding-left: 20px; }
.step { color: #59636e; }
.step.current { color: #1f2328; }
button { margin-top: 24px; padding: 8px 16px; font-size: 14px; border: 1px solid #d1d9e0; border-radius: 6px; background: #f6f8fa; color: #1f2328; }
</style>
</head>
<body>
<main>
<h1>Connect a repository</h1>
<p>Replica needs access to a repository.</p>
<h2>Permissions</h2>
<ul>
<li>Read contents</li>
<li>Read and write pull requests</li>
<li>Read actions</li>
</ul>
<h2>Setup</h2>
<ol>
<li class="step">Install app</li>
<li class="step current">Choose repository</li>
<li class="step">Import builds</li>
</ol>
<button type="button">Continue</button>
</main>
</body>
</html>
`

/** Loom's first attempt: presentation changes plus a heading rewrite that Loom may not make. */
export const scriptedLoomFirstAttempt: ScriptedEdit[] = [
  {
    find: "h1 { font-size: 20px; margin: 0 0 8px; }",
    replace: "h1 { font-size: 28px; font-weight: 600; margin: 0 0 12px; }",
  },
  { find: "<h1>Connect a repository</h1>", replace: "<h1>Connect GitHub</h1>" },
]

/** Loom's corrected attempt: the same intent through styles only. */
export const scriptedLoomCorrection: ScriptedEdit[] = [
  {
    find: "h1 { font-size: 20px; margin: 0 0 8px; }",
    replace: "h1 { font-size: 28px; font-weight: 600; margin: 0 0 12px; }",
  },
  {
    find: ".step.current { color: #1f2328; }",
    replace:
      ".step.current { color: #1f2328; font-weight: 600; border-left: 3px solid #0969da; padding-left: 8px; margin-left: -11px; }",
  },
  {
    find: "button { margin-top: 24px; padding: 8px 16px; font-size: 14px; border: 1px solid #d1d9e0; border-radius: 6px; background: #f6f8fa; color: #1f2328; }",
    replace:
      "button { margin-top: 24px; padding: 10px 20px; font-size: 14px; font-weight: 600; border: 1px solid #1f883d; border-radius: 6px; background: #1f883d; color: #ffffff; }",
  },
]

/** Echo's proposal: clearer permission reasons, named progress, and a specific next action. */
export const scriptedEchoEdits: ScriptedEdit[] = [
  {
    find: "<p>Replica needs access to a repository.</p>",
    replace:
      "<p>Choose one repository to prototype in. You can change or remove access at any time in GitHub settings.</p>",
  },
  {
    find: "<li>Read contents</li>",
    replace: "<li>Read contents, to load your prototype source</li>",
  },
  {
    find: "<li>Read and write pull requests</li>",
    replace: "<li>Read and write pull requests, to post review links on your changes</li>",
  },
  {
    find: "<li>Read actions</li>",
    replace: "<li>Read actions, to import the builds your workflow publishes</li>",
  },
  { find: "<h2>Setup</h2>", replace: "<h2>Setup: step 2 of 3</h2>" },
  {
    find: '<button type="button">Continue</button>',
    replace: '<button type="button">Choose a repository</button>',
  },
]
