import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import { redactFolder, redactSecrets, screenLogLine } from "./index.ts"

// Built at runtime so the repository holds no credential-shaped text.
const secrets = {
  "GitHub token": `ghp_${"A1b2".repeat(9)}`,
  "GitHub Actions token": `ghs_${"x".repeat(40)}`,
  "fine-grained GitHub token": `github_pat_11ABCDEFG0_${"a".repeat(59)}`,
  "npm token": `npm_${"A1b2C3".repeat(6)}`,
  "AWS access key": `AKIA${"IOSFODNN7EXAMPLE"}`,
  "AWS session key": `ASIA${"Q3EGRWVUKB2X4ZMV"}`,
  "Slack token": `xoxb-${"1234567890-abcdefghij"}`,
  JWT: [
    "eyJhbGciOiJIUzI1NiJ9",
    "eyJzdWIiOiIxMjM0NTY3ODkwIn0",
    "dozjgNryP4J3jVmNHl0w5N_XgL0n3",
  ].join("."),
  "JWT as long as an Entra ID token listing 200 groups": [
    `eyJ${"a".repeat(30)}`,
    `eyJ${"b".repeat(11_997)}`,
    "c".repeat(342),
  ].join("."),
  "private key": `-----BEGIN RSA ${"PRIVATE KEY"}-----\nMIIEowIBAAKCAQEAx9\nAbCdEf+/=\n-----END RSA ${"PRIVATE KEY"}-----`,
}

const folders: string[] = []

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })))
})

describe("redactSecrets", () => {
  it.each<[string, string, string]>([
    ...Object.entries(secrets).map(([kind, secret]): [string, string, string] => [
      kind,
      `Before ${secret} after.`,
      "Before [redacted] after.",
    ]),
    [
      "token glued to a variable name",
      `GITHUB_TOKEN_${secrets["GitHub Actions token"]}=1`,
      "GITHUB_TOKEN_[redacted]=1",
    ],
    [
      "private key without its end line",
      `Key: -----BEGIN ${"PRIVATE KEY"}-----\nMIIEowIBAAKCAQEAx9`,
      "Key: [redacted]",
    ],
    [
      "private key with encryption headers",
      `Before -----BEGIN RSA ${"PRIVATE KEY"}-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,5E0C2C0A4F1B2D3E\n\nMIIEowIBAAKCAQEAx9\n-----END RSA ${"PRIVATE KEY"}----- after.`,
      "Before [redacted] after.",
    ],
  ])("replaces a %s and keeps the text around it", (_, input, expected) => {
    expect(redactSecrets(input)).toEqual({ text: expected, found: 1 })
  })

  it("removes every line of a key a diff deletes, also inside escaped JSON", () => {
    const diff = [
      "@@ -1,4 +0,0 @@",
      `------BEGIN RSA ${"PRIVATE KEY"}-----`,
      "-MIIEowIBAAKCAQEAx9",
      "-AbCdEf+/=",
      `------END RSA ${"PRIVATE KEY"}-----`,
      "",
    ].join("\n")
    const screened = "@@ -1,4 +0,0 @@\n-[redacted]\n"

    expect(redactSecrets(diff)).toEqual({ text: screened, found: 1 })
    const nested = redactSecrets(JSON.stringify(JSON.stringify(diff)))
    expect(nested.found).toBe(1)
    expect(JSON.parse(JSON.parse(nested.text))).toBe(screened)
  })

  it("removes a key shown as context and added lines with Windows line breaks, also inside escaped JSON", () => {
    const diff = [
      "@@ -1,3 +1,4 @@\n",
      ` -----BEGIN ${"PRIVATE KEY"}-----\r\n`,
      " MIIEowIBAAKCAQEAx9\r\n",
      "+AbCdEf+/=\r\n",
      ` -----END ${"PRIVATE KEY"}-----\r\n`,
    ].join("")
    const screened = "@@ -1,3 +1,4 @@\n [redacted]\r\n"

    expect(redactSecrets(diff)).toEqual({ text: screened, found: 1 })
    const escaped = redactSecrets(JSON.stringify(diff))
    expect(escaped.found).toBe(1)
    expect(JSON.parse(escaped.text)).toBe(screened)
  })

  it("removes an npm token after an escaped backslash but keeps an escaped line break before pm_", () => {
    const token = secrets["npm token"]
    const record = {
      afterBackslash: `\\${token}`,
      // Not a token: after the escaped backslash, the n belongs to an escaped line break.
      afterLineBreak: `\\\n${token.slice(1)}`,
    }

    const { text, found } = redactSecrets(JSON.stringify(record))

    expect(found).toBe(1)
    expect(JSON.parse(text)).toEqual({
      afterBackslash: "\\[redacted]",
      afterLineBreak: record.afterLineBreak,
    })
  })

  it("removes a JWT after an escaped control character but keeps one whose code ends in the e of eyJ", () => {
    const record = {
      afterControl: `\u001e${secrets.JWT}`,
      // Not a JWT: the e belongs to the escaped control character before it.
      inControl: `\u001e${secrets.JWT.slice(1)}`,
    }

    const { text, found } = redactSecrets(JSON.stringify(record))

    expect(found).toBe(1)
    expect(JSON.parse(text)).toEqual({
      afterControl: "\u001e[redacted]",
      inControl: record.inControl,
    })
  })

  it("keeps an AWS key shape whose A ends an uppercase JSON character code", () => {
    // Not a key: the A belongs to the escaped line break before it.
    const json = `{"text":"\\u000${secrets["AWS access key"]}"}`

    expect(redactSecrets(json)).toEqual({ text: json, found: 0 })
  })

  it("screens a long run of token characters full of eyJ quickly", () => {
    // Without a cap on each part's length, every eyJ would scan to the end of the run.
    const text = `${"eyJ".repeat(3_000)}${"a".repeat(4_000_000)}`

    const start = performance.now()
    const { found } = redactSecrets(text)
    const elapsed = performance.now() - start

    expect(found).toBe(0)
    expect(elapsed).toBeLessThan(2_000)
  }, 60_000)

  it("keeps a screened JSON file valid, with its commit SHAs, while removing escaped keys", () => {
    const key = secrets["private key"]
    const head = "0123456789abcdef0123456789abcdef01234567"
    const record = {
      head,
      base: "f".repeat(64),
      findings: [{ title: "A key is committed", body: `The file holds:\n${key}\n` }],
      transcript: JSON.stringify({ content: `${key}\n` }),
      token: secrets["GitHub token"],
      // Not a token: the n belongs to the escaped line break before it.
      note: `Line\npm_${"A1b2C3".repeat(6)}`,
    }

    const { text, found } = redactSecrets(JSON.stringify(record, null, 2))

    expect(found).toBe(3)
    expect(text).not.toMatch(/PRIVATE KEY|MIIEow|AbCdEf/)
    const screened = JSON.parse(text)
    expect(screened).toMatchObject({
      head,
      base: record.base,
      token: "[redacted]",
      note: record.note,
    })
    expect(screened.findings[0].body).toBe("The file holds:\n[redacted]\n")
    expect(JSON.parse(screened.transcript)).toEqual({ content: "[redacted]\n" })
  })
})

describe("screenLogLine", () => {
  it("keeps a message on one line, and removes a key that spans its lines", () => {
    const message = `Bad reply:\r\n${secrets["private key"]}\n::add-mask::x\r::error::y\u0085::warning::z\u2028\u001b[31mred`

    const line = screenLogLine(message)

    expect(line).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/)
    expect(line).not.toMatch(/PRIVATE KEY|MIIEow|AbCdEf/)
    expect(line).toMatch(/^Bad reply:.*::add-mask::x.*::error::y.*::warning::z.*\[31mred$/)
  })

  it("breaks the runner's older command marker wherever it appears in the line", () => {
    // Removing the token leaves "##[redacted]".
    const message = `Reviewing docs/##[add-mask]x.md, ###[set-output name=y]z and ##${secrets["GitHub token"]}`

    const line = screenLogLine(message)

    expect(line).not.toContain("##[")
    expect(line).toMatch(/^Reviewing docs\/##.*add-mask\]x\.md, ###.*set-output name=y\]z and ##/)
  })
})

describe("redactFolder", () => {
  it("screens nested files in place and lists only the ones it changed", async () => {
    const folder = await realpath(await mkdtemp(join(tmpdir(), "screen-secrets-")))
    folders.push(folder)
    await mkdir(join(folder, "transcripts"))
    const clean = '{ "head": "0123456789abcdef0123456789abcdef01234567" }\n'
    await writeFile(join(folder, "review.md"), `Token: ${secrets["GitHub token"]}\n`)
    await writeFile(
      join(folder, "transcripts", "replica-1.jsonl"),
      `${JSON.stringify({ text: secrets["AWS access key"] })}\n${JSON.stringify({ text: secrets.JWT })}\n`,
    )
    await writeFile(join(folder, "review.json"), clean)

    const changed = await redactFolder(folder)

    expect(changed.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: "review.md", found: 1 },
      { path: join("transcripts", "replica-1.jsonl"), found: 2 },
    ])
    expect(await readFile(join(folder, "review.md"), "utf8")).toBe("Token: [redacted]\n")
    expect(await readFile(join(folder, "transcripts", "replica-1.jsonl"), "utf8")).toBe(
      '{"text":"[redacted]"}\n{"text":"[redacted]"}\n',
    )
    expect(await readFile(join(folder, "review.json"), "utf8")).toBe(clean)
  })
})
