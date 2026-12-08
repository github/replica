import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dailyTotals, pacificBaseline, pacificDate, utcDate } from "./stars.mjs";

const repo = "github/replica";
const outputDir = process.argv[2] ?? "_site";
const sourceDir = dirname(fileURLToPath(import.meta.url));
const pagesBaseUrl = new URL(process.env.STARS_PAGES_BASE_URL ?? "https://github.github.com/replica/");

async function request(url) {
  const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`${url} returned ${response.status}: ${await response.text()}`);
  return response;
}

function nextLink(header) {
  return header?.split(",").map((part) => part.match(/<([^>]+)>;\s*rel="next"/)?.[1]).find(Boolean);
}

async function starHistory() {
  const weeks = [];
  let url = `https://api.github.com/repos/${repo}/stargazers/history?per_page=30`;
  while (url) {
    const response = await request(url);
    weeks.push(...await response.json());
    url = nextLink(response.headers.get("link"));
  }
  return weeks;
}

async function previousPublishedData() {
  for (const path of ["stars/stars.json", "stars.json"]) {
    const url = new URL(path, pagesBaseUrl);
    const response = await fetch(url, { cache: "no-store" });
    if (response.status === 404) continue;
    if (!response.ok) throw new Error(`${url} returned ${response.status}: ${await response.text()}`);
    return response.json();
  }
  return null;
}

const weeks = await starHistory();
const { stargazers_count: total } = await (await request(`https://api.github.com/repos/${repo}`)).json();
const generatedAt = new Date().toISOString();
const daily = dailyTotals(weeks, utcDate(generatedAt));
if (daily.length > 0) daily.at(-1).stars = total;
const today = pacificDate(generatedAt);
const previous = await previousPublishedData();
const baseline = pacificBaseline(previous?.repo === repo ? previous : null, today, total, generatedAt);

const starsDir = join(outputDir, "stars");
await mkdir(starsDir, { recursive: true });
await writeFile(join(starsDir, "stars.json"), `${JSON.stringify({ repo, generatedAt, total, daily, ...baseline })}\n`);
await Promise.all(["index.html", "stars.mjs"].map((file) => copyFile(join(sourceDir, file), join(starsDir, file))));
await writeFile(join(outputDir, "index.html"), `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="refresh" content="0; url=/replica/stars/">
  <link rel="canonical" href="/replica/stars/">
  <title>Replica stars</title>
</head>
<body>
  <p>Opening <a href="/replica/stars/">Replica stars</a>…</p>
  <script>location.replace("/replica/stars/");</script>
</body>
</html>
`);
console.log(`Wrote ${daily.length} days for ${repo} (${total} stars); Pacific baseline ${baseline.pacificStartCount} on ${baseline.pacificDate}`);
