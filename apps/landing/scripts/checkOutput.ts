import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DOCS_BASE_URL, DOCS_LOCALES, DOCS_ROUTES, LEGAL_DOC_ROUTES } from "../../../src/constants/docsLocales";

const outputRoot = join(import.meta.dir, "..", "dist");
const readRequired = (path: string): string => readFileSync(join(outputRoot, path), "utf8");
const publishedLocales = DOCS_LOCALES.filter((entry) => entry.docsTree);
const landingPath = (localeId: string) => (localeId === "en" ? "index.html" : join(localeId, "index.html"));
const landingUrl = (localeId: string) => `https://tomoribot.app${localeId === "en" ? "/" : `/${localeId}/`}`;

const sitemap = readRequired("sitemap-0.xml");
const introduction = readRequired("en/introduction/index.html");
if (!/<meta[^>]+http-equiv="refresh"[^>]+content="\d+;url=\/"/i.test(introduction)) {
  throw new Error("The introduction path on the landing host must lead to the homepage");
}

for (const locale of publishedLocales) {
  const html = readRequired(landingPath(locale.id));
  const canonicalUrl = landingUrl(locale.id);
  const docsUrl = `${DOCS_BASE_URL}/${locale.id}/introduction/`;
  const quickstartUrl = `${DOCS_BASE_URL}/${locale.id}${DOCS_ROUTES.QUICKSTART}`;

  if (/<meta[^>]+(?:name="robots"[^>]+content="[^"]*noindex|http-equiv="refresh")/i.test(html)) {
    throw new Error(`The ${locale.id} landing page must allow indexing and serve its content directly`);
  }
  if (!sitemap.includes(`<loc>${canonicalUrl}</loc>`)) {
    throw new Error(`The sitemap is missing the ${locale.id} landing page`);
  }
  if (!html.includes(`<html lang="${locale.lang}"`)) {
    throw new Error(`The ${locale.id} landing page has the wrong document language`);
  }
  if (!html.includes(`<link rel="canonical" href="${canonicalUrl}">`)) {
    throw new Error(`The ${locale.id} landing page has no self-referencing canonical URL`);
  }
  if (!html.match(/<header\b[\s\S]*?<\/header>/)?.[0].includes(`href="${docsUrl}"`)) {
    throw new Error(`The ${locale.id} header has no localized introduction link`);
  }
  if (!html.includes(`<a class="docs" href="${quickstartUrl}"`)) {
    throw new Error(`The ${locale.id} landing page must link directly to its Quickstart guide`);
  }
  for (const route of Object.values(LEGAL_DOC_ROUTES)) {
    if (!html.includes(`href="${DOCS_BASE_URL}/${locale.id}${route}"`)) {
      throw new Error(`The ${locale.id} landing page is missing its ${route} link`);
    }
  }
  for (const documentationLocale of publishedLocales) {
    const documentationUrl = `https://docs.tomoribot.app/${documentationLocale.id}/introduction/`;
    if (!html.includes(`href="${documentationUrl}"`)) {
      throw new Error(`The ${locale.id} landing page has no ${documentationLocale.id} documentation link`);
    }
  }
  for (const alternateLocale of publishedLocales) {
    const alternateUrl = landingUrl(alternateLocale.id);
    if (!html.includes(`hreflang="${alternateLocale.lang}" href="${alternateUrl}"`)) {
      throw new Error(`The ${locale.id} landing page is missing its ${alternateLocale.id} alternate`);
    }
    const alternatePath = new URL(alternateUrl).pathname;
    if (!html.includes(`<a href="${alternatePath}" hreflang="${alternateLocale.lang}"`)) {
      throw new Error(`The ${locale.id} landing page has no crawlable ${alternateLocale.id} language link`);
    }
  }
  if (!html.includes(`hreflang="x-default" href="${landingUrl("en")}"`)) {
    throw new Error(`The ${locale.id} landing page is missing its x-default alternate`);
  }
}

readRequired("robots.txt");
readRequired("sitemap-index.xml");

console.log("Product landing page canonicals, locale links, hreflang, robots file, and sitemap verified");
