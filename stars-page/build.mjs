import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dailyTotals, utcDate } from "./stars.mjs";

const repo = process.env.STARS_REPO ?? "github/replica";
const outputDir = process.argv[2] ?? "_site";
const sourceDir = dirname(fileURLToPath(import.meta.url));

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

const weeks = await starHistory();
const { stargazers_count: total } = await (await request(`https://api.github.com/repos/${repo}`)).json();
const generatedAt = new Date().toISOString();
const daily = dailyTotals(weeks, utcDate(generatedAt));
if (daily.length > 0) daily.at(-1).stars = total;

await mkdir(outputDir, { recursive: true });
await writeFile(join(outputDir, "stars.json"), `${JSON.stringify({ repo, generatedAt, total, daily })}\n`);
await Promise.all(["index.html", "stars.mjs"].map((file) => copyFile(join(sourceDir, file), join(outputDir, file))));
console.log(`Wrote ${daily.length} days for ${repo} (${total} stars) to ${outputDir}`);
