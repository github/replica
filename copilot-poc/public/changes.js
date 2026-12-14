// Changes: reads unified diffs and turns the worker's /api/changes answer into the canvas's revisions. Pure functions,
// shared by app.js and tests/changes.test.mjs, so they hang off globalThis (window in the page). As in Replica's
// Hub, where each pushed commit is one Build, each commit is one revision.
;(() => {
  // The rows of a unified diff in GitHub's patch format. A hunk row carries how many unchanged lines it skips since
  // the previous hunk; "\ No newline at end of file" markers are not lines of the file.
  function diffRows(text) {
    const rows = []
    let o = 0
    let n = 0
    let next = 1
    const lines = text.split("\n")
    if (lines.length && lines[lines.length - 1] === "") lines.pop()
    for (const line of lines) {
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line)
      if (hunk) {
        o = Number(hunk[1])
        n = Number(hunk[2])
        rows.push({ kind: "hunk", text: line, gap: Math.max(0, o - next) })
        continue
      }
      if (line.startsWith("\\")) continue
      const sign = line[0]
      const body = line.slice(1)
      if (sign === "+") rows.push({ kind: "add", n: n++, sign, text: body })
      else if (sign === "-") rows.push({ kind: "del", o: o++, sign, text: body })
      else rows.push({ kind: "ctx", o: o++, n: n++, sign: " ", text: body })
      next = o
    }
    return rows
  }

  // A file from GitHub in the shape the canvas draws: its patch, or a plain note when GitHub sends none.
  const NOTES = {
    removed: "File deleted.",
    renamed: "Renamed, with no changes to its contents.",
  }
  function fromGitHub(file) {
    return {
      path: file.path,
      text: file.patch ?? "",
      note:
        file.patch == null
          ? (NOTES[file.status] ??
            "Binary, or too large to show here. Open it on GitHub to see it.")
          : null,
      add: file.additions,
      del: file.deletions,
    }
  }

  // The answer's commits as revisions, oldest first. When earlier commits were left out, the rest keep their numbers.
  function realRevisions(data) {
    return data.revisions.map((r, i) => ({
      id: r.sha,
      n: data.more + i + 1,
      title: r.title,
      author: r.author,
      sha: r.sha,
      files: r.files.map(fromGitHub),
      stat: r.files.reduce(
        (acc, f) => ({ add: acc.add + f.additions, del: acc.del + f.deletions }),
        { add: 0, del: 0 },
      ),
    }))
  }

  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`

  // Only github.com links are opened from the header.
  const githubLink = (url) =>
    typeof url === "string" && url.startsWith("https://github.com/") ? url : null

  globalThis.changeKit = { diffRows, fromGitHub, realRevisions, plural, githubLink }
})()
