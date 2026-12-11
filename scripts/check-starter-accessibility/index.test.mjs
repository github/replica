import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import { checkStarterAccessibility } from "./index.mjs"

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url))

async function builtFixture(t, routes, html, exceptions) {
  const root = await mkdtemp(path.join(repositoryRoot, ".starter-accessibility-test-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, "dist"))
  await writeFile(path.join(root, "dist/index.html"), html)
  const configPath = path.join(root, "accessibility.json")
  await writeFile(configPath, JSON.stringify({ routes, exceptions }))
  return { root, configPath }
}

test("clean root, hash and history routes pass after rendering in isolated contexts", async (t) => {
  const { root, configPath } = await builtFixture(
    t,
    [
      { path: "/", heading: "Overview" },
      { path: "/#/settings", heading: "Settings" },
      { path: "/history", heading: "History" },
    ],
    `<!doctype html>
    <html lang="en">
      <head><meta charset="utf-8"><title>Accessible starter</title></head>
      <body>
        <main></main>
        <script>
          setTimeout(() => {
            const heading = document.createElement("h1")
            heading.textContent = location.hash === "#/settings" ? "Settings"
              : location.pathname === "/history" ? "History" : "Overview"
            document.querySelector("main").append(heading)
            if (localStorage.getItem("visited")) {
              const link = document.createElement("a")
              link.id = "stale-context"
              link.href = "#details"
              link.innerHTML = '<span aria-hidden="true">+</span>'
              document.querySelector("main").append(link)
            }
            localStorage.setItem("visited", "yes")
          }, 750)
        </script>
      </body>
    </html>`,
  )

  await checkStarterAccessibility(root, configPath)
})

test("an unnamed link visible only at narrow widths reports its route, rule and selector", async (t) => {
  const { root, configPath } = await builtFixture(
    t,
    [
      { path: "/", heading: "Overview" },
      { path: "/reports", heading: "Reports" },
    ],
    `<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8"><title>Reports</title>
        <style>@media (min-width: 600px) { #narrow-link { display: none; } }</style>
      </head>
      <body>
        <main><h1>Overview</h1></main>
        <script>
          if (location.pathname === "/reports") {
            document.querySelector("h1").textContent = "Reports"
            document.querySelector("main").insertAdjacentHTML("beforeend",
              '<a id="narrow-link" href="#details"><span aria-hidden="true">+</span></a>')
          }
        </script>
      </body>
    </html>`,
  )

  await assert.rejects(checkStarterAccessibility(root, configPath), (error) => {
    assert.match(error.message, /\/reports/)
    assert.match(error.message, /narrow/i)
    assert.match(error.message, /link-name/)
    assert.match(error.message, /#narrow-link/)
    return true
  })
})

test("a visible-label mismatch still fails when the control has an exception for another rule", async (t) => {
  const { root, configPath } = await builtFixture(
    t,
    [
      { path: "/", heading: "Overview" },
      { path: "/#/settings", heading: "Settings" },
    ],
    `<!doctype html>
    <html lang="en">
      <head><meta charset="utf-8"><title>Settings</title></head>
      <body>
        <main><h1>Overview</h1></main>
        <script>
          if (location.hash === "#/settings") {
            document.querySelector("h1").textContent = "Settings"
            document.querySelector("main").insertAdjacentHTML("beforeend",
              '<button id="delete-project" aria-label="Save changes">Delete project</button>')
          }
        </script>
      </body>
    </html>`,
    [
      {
        rule: "aria-hidden-focus",
        selector: "#delete-project",
        reason: "An exception for another rule must not hide a visible-label mismatch.",
      },
    ],
  )

  await assert.rejects(checkStarterAccessibility(root, configPath), (error) => {
    assert.match(error.message, /\/#\/settings/)
    assert.match(error.message, /desktop|narrow/i)
    assert.match(error.message, /label-content-name-mismatch/)
    assert.match(error.message, /#delete-project/)
    return true
  })
})

test("a focus-marker exception leaves nearby hidden focus violations reportable", async (t) => {
  const routes = [{ path: "/", heading: "Overview" }]
  const html = `<!doctype html>
    <html lang="en">
      <head><meta charset="utf-8"><title>Focus markers</title></head>
      <body>
        <main>
          <h1>Overview</h1>
          <i id="tabster-marker" data-tabster-dummy aria-hidden="true" role="none" tabindex="0">*</i>
        </main>
      </body>
    </html>`
  const { root, configPath } = await builtFixture(t, routes, html)

  await assert.rejects(checkStarterAccessibility(root, configPath), (error) => {
    assert.match(error.message, /aria-hidden-focus/)
    assert.match(error.message, /#tabster-marker/)
    return true
  })

  await writeFile(
    configPath,
    JSON.stringify({
      routes,
      exceptions: [
        {
          rule: "aria-hidden-focus",
          selector: '[data-tabster-dummy][aria-hidden="true"]',
          reason: "Fluent Tabster uses hidden focus markers to manage keyboard navigation.",
        },
      ],
    }),
  )

  await checkStarterAccessibility(root, configPath)

  await writeFile(
    path.join(root, "dist/index.html"),
    html.replace(
      "</main>",
      '<div id="hidden-controls" aria-hidden="true"><button>Delete project</button></div></main>',
    ),
  )

  await assert.rejects(checkStarterAccessibility(root, configPath), (error) => {
    assert.match(error.message, /aria-hidden-focus/)
    assert.match(error.message, /#hidden-controls/)
    assert.doesNotMatch(error.message, /#tabster-marker/)
    return true
  })
})

test("crowded tiny controls fail the WCAG 2.2 target-size check", async (t) => {
  const { root, configPath } = await builtFixture(
    t,
    [{ path: "/", heading: "Pagination" }],
    `<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8"><title>Pagination</title>
        <style>
          .pagination { display: flex; gap: 2px; }
          button { width: 12px; height: 12px; padding: 0; border: 0; }
        </style>
      </head>
      <body>
        <main>
          <h1>Pagination</h1>
          <div class="pagination">
            <button id="previous" aria-label="Previous item"></button>
            <button id="next" aria-label="Next item"></button>
          </div>
        </main>
      </body>
    </html>`,
  )

  await assert.rejects(checkStarterAccessibility(root, configPath), (error) => {
    assert.match(error.message, /desktop|narrow/i)
    assert.match(error.message, /target-size/)
    assert.match(error.message, /#previous/)
    assert.match(error.message, /#next/)
    return true
  })
})

test("a rendered heading does not let a crashed app pass", async (t) => {
  const { root, configPath } = await builtFixture(
    t,
    [{ path: "/broken", heading: "Broken page" }],
    `<!doctype html>
    <html lang="en">
      <head><meta charset="utf-8"><title>Broken page</title></head>
      <body>
        <main><h1>Broken page</h1></main>
        <script>throw new Error("Fixture rendering crashed")</script>
      </body>
    </html>`,
  )

  await assert.rejects(checkStarterAccessibility(root, configPath), (error) => {
    assert.match(error.message, /\/broken/)
    assert.match(error.message, /desktop|narrow/i)
    assert.match(error.message, /Fixture rendering crashed/)
    return true
  })
})

test("an empty route inventory fails instead of reporting an unchecked build as accessible", async (t) => {
  const { root, configPath } = await builtFixture(
    t,
    [],
    '<!doctype html><html lang="en"><title>Unchecked</title><body></body></html>',
  )

  await assert.rejects(checkStarterAccessibility(root, configPath), /route/i)
})

test("an error thrown while the scan runs still fails the route", async (t) => {
  const { root, configPath } = await builtFixture(
    t,
    [{ path: "/late", heading: "Late failure" }],
    `<!doctype html>
    <html lang="en">
      <head><meta charset="utf-8"><title>Late failure</title></head>
      <body>
        <main><h1>Late failure</h1></main>
        <script>
          let scanner
          Object.defineProperty(window, "axe", {
            configurable: true,
            get: () => scanner,
            set(value) {
              scanner = value
              setTimeout(() => { throw new Error("Crashed during scan") })
            },
          })
        </script>
      </body>
    </html>`,
  )

  await assert.rejects(checkStarterAccessibility(root, configPath), (error) => {
    assert.match(error.message, /\/late/)
    assert.match(error.message, /Crashed during scan/)
    return true
  })
})
