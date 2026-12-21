import { parseArgs } from "node:util";
import { $ } from "bun";

const INDEXNOW_KEY = "228147cabbfd2c947b791bb0a043bc32";
const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
const SHARED_SITE_INPUT = "src/constants/docsLocales.ts";
const SITES = {
  "tomoribot.app": { appDir: "apps/landing/" },
  "docs.tomoribot.app": { appDir: "apps/docs/" },
} as const;
type Host = keyof typeof SITES;

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return response.text();
}

function extractLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1].trim());
}

async function collectSitemapUrls(host: Host): Promise<string[]> {
  const sitemaps = extractLocs(await fetchText(`https://${host}/sitemap-index.xml`));
  const urls = (await Promise.all(sitemaps.map(async (sitemap) => extractLocs(await fetchText(sitemap))))).flat();
  const foreign = urls.find((url) => new URL(url).hostname !== host);
  if (foreign) throw new Error(`${host} sitemap lists ${foreign}, which IndexNow rejects in a ${host} batch`);
  return urls;
}

function docsPageUrl(file: string): string | undefined {
  const match = file.match(/^docs\/([^/]+)\/(.+)\.mdx?$/);
  if (!match) return undefined;
  const slug = match[2].replace(/(^|\/)(README|index)$/i, "");
  return `https://docs.tomoribot.app/${match[1]}/${slug ? `${slug}/` : ""}`;
}

// Deleted pages are skipped: the sitemap no longer lists them, and moved pages already answer with a 301.
function selectChangedUrls(host: Host, changedFiles: string[], sitemapUrls: string[]): string[] {
  if (changedFiles.some((file) => file.startsWith(SITES[host].appDir) || file === SHARED_SITE_INPUT)) {
    return sitemapUrls;
  }
  if (host !== "docs.tomoribot.app") return [];
  const changedPages = new Set(changedFiles.map(docsPageUrl));
  return sitemapUrls.filter((url) => changedPages.has(url));
}

async function submitHost(host: Host, changedFiles: string[] | undefined): Promise<void> {
  const keyLocation = `https://${host}/${INDEXNOW_KEY}.txt`;
  if ((await fetchText(keyLocation)).trim() !== INDEXNOW_KEY) {
    throw new Error(`${keyLocation} does not serve the IndexNow key. Deploy the site first.`);
  }
  const sitemapUrls = await collectSitemapUrls(host);
  const urlList = changedFiles ? selectChangedUrls(host, changedFiles, sitemapUrls) : sitemapUrls;
  if (urlList.length === 0) {
    console.log(`${host}: no published page changed.`);
    return;
  }
  const response = await fetch(INDEXNOW_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host, key: INDEXNOW_KEY, keyLocation, urlList }),
  });
  if (!response.ok) {
    throw new Error(`IndexNow rejected ${host}: HTTP ${response.status} ${await response.text()}`);
  }
  console.log(`${host}: submitted ${urlList.length} URLs (HTTP ${response.status}).`);
}

const { values } = parseArgs({ options: { host: { type: "string" }, since: { type: "string" } } });
if (values.host && !(values.host in SITES)) {
  throw new Error(`--host must be one of: ${Object.keys(SITES).join(", ")}`);
}
const hosts = values.host ? [values.host as Host] : (Object.keys(SITES) as Host[]);
const changedFiles = values.since
  ? (await $`git diff --name-only ${values.since} HEAD`.text()).split("\n").filter(Boolean)
  : undefined;

for (const host of hosts) {
  await submitHost(host, changedFiles).catch((error: unknown) => {
    process.exitCode = 1;
    console.error(error instanceof Error ? error.message : `${host}: submission failed.`);
  });
}
