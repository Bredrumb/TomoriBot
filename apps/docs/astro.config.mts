import { defineConfig } from "astro/config";
import { unified } from "@astrojs/markdown-remark";
import starlight from "@astrojs/starlight";
import sitemap from "@astrojs/sitemap";
import starlightLlmsTxt from "starlight-llms-txt";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { remarkHeadingIds } from "./src/remarkHeadingIds";
import { remarkLocaleLinks } from "./src/remarkLocaleLinks";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sourceDates } from "../sitemap";
import {
  DEFAULT_DOCS_LOCALE_ID,
  DOCS_LOCALES,
  PUBLISHED_DOCS_LOCALES,
  getDocsLocaleConfig,
  normalizePageId,
  pageIdToRoute,
} from "../../src/constants/docsLocales";

// Starlight strips "src/content/docs/" when autogenerating sidebars, so link ../../docs here via a directory junction
// (avoids admin privileges on Windows).
const __dirname = dirname(fileURLToPath(import.meta.url));
const junctionPath = resolve(__dirname, "src/content/docs");
const docsTarget = resolve(__dirname, "../../docs");
const defaultLocaleTarget = resolve(docsTarget, DEFAULT_DOCS_LOCALE_ID);
const lastmodByPath = new Map<string, string>();
for (const [file, date] of sourceDates(docsTarget)) {
  if (isMarkdownFile(file)) lastmodByPath.set(`/${pageIdToRoute(normalizePageId(file))}/`, date.toISOString());
}

if (!existsSync(junctionPath)) {
  mkdirSync(resolve(__dirname, "src/content"), { recursive: true });
  symlinkSync(docsTarget, junctionPath, "junction");
}

const sidebarLocales = DOCS_LOCALES.filter((locale) => locale.docsTree);
const translatedLocales = sidebarLocales.filter((locale) => locale.id !== DEFAULT_DOCS_LOCALE_ID);

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const maxOrder = Number.MAX_SAFE_INTEGER;

const segmentLabelOverrides = {
  ai: "AI",
  api: "API",
  db: "DB",
  discord: "Discord",
  ltm: "LTM",
  mcp: "MCP",
  novelai: "NovelAI",
  rag: "RAG",
  sillytavern: "SillyTavern",
  stm: "STM",
  stt: "STT",
  tts: "TTS",
};

const groupDirectoryConfig = {
  "features/capabilities/tools-and-extensions": {
    label: "Tools & Extensions",
    order: 1,
  },
  "features/capabilities/media-generation": {
    label: "Media Generation",
    order: 3,
  },
  "features/capabilities/voice-chat": {
    label: "Voice Chat",
    order: 4,
    translations: {
      ja: "ボイスチャット",
      "zh-TW": "語音聊天",
      "zh-CN": "语音聊天",
      "es-419": "Chat de voz",
      "pt-BR": "Chat de Voz",
      vi: "Trò chuyện thoại",
    },
  },
  "features/chatting-personality": {
    label: "Chatting & Personality",
    order: 1,
    translations: {
      ja: "チャットと性格",
      "zh-TW": "聊天與人格",
      "zh-CN": "聊天与人格",
      "es-419": "Chat y personalidad",
      "pt-BR": "Bate-papo & Personalidade",
      vi: "Trò chuyện & cá tính",
    },
  },
  "features/knowledge": {
    label: "Knowledge",
    order: 2,
    translations: {
      ja: "知識",
      "zh-TW": "知識",
      "zh-CN": "知识",
      "es-419": "Conocimiento",
      "pt-BR": "Conhecimento",
      vi: "Tri thức",
    },
  },
  "features/knowledge/memory": {
    label: "Memory",
    order: 1,
    translations: {
      ja: "記憶",
      "zh-TW": "記憶",
      "zh-CN": "记忆",
      "es-419": "Memoria",
      "pt-BR": "Memória",
      vi: "Bộ nhớ",
    },
  },
  "features/capabilities": {
    label: "Capabilities",
    order: 3,
    translations: {
      ja: "機能",
      "zh-TW": "功能",
      "zh-CN": "功能",
      "es-419": "Capacidades",
      "pt-BR": "Capacidades",
      vi: "Tính năng",
    },
  },
  "features/setup-administration": {
    label: "Setup & Administration",
    order: 4,
    translations: {
      ja: "設定と管理",
      "zh-TW": "設定與管理",
      "zh-CN": "设置与管理",
      "es-419": "Configuración y administración",
      "pt-BR": "Configuração & Administração",
      vi: "Thiết lập và quản trị",
    },
  },
  "features/integrations": {
    label: "Integrations",
    order: 5,
    translations: {
      ja: "連携",
      "zh-TW": "整合",
      "zh-CN": "集成",
      "es-419": "Integraciones",
      "pt-BR": "Integrações",
      vi: "Tích hợp",
    },
  },
};

function buildSidebarSection(directory) {
  const dirPath = resolve(defaultLocaleTarget, directory);
  const readmePath = getReadmePath(dirPath);
  const readmeData = readmePath ? readFrontmatter(readmePath) : {};

  return {
    label: getGroupLabel(readmeData, directory),
    collapsed: true,
    items: buildDirectoryItems(dirPath, directory).map((node) => node.item),
    ...buildSidebarTranslations(dirPath),
  };
}

// Untranslated directories keep the default label because Starlight serves default locale content there, so a
// translated label would misname English text.
function buildSidebarTranslations(dirPath, slugPrefix) {
  const translations = {};
  const configuredTranslations = slugPrefix ? groupDirectoryConfig[slugPrefix]?.translations : undefined;

  for (const locale of translatedLocales) {
    const localizedDir = join(docsTarget, locale.id, relative(defaultLocaleTarget, dirPath));
    const localizedReadme = getReadmePath(localizedDir);
    if (localizedReadme) {
      const data = readFrontmatter(localizedReadme);
      const label = data.sidebar?.groupLabel ?? data.groupLabel ?? data.title;
      if (label) {
        translations[locale.lang] = label;
        continue;
      }
    }

    const fallbackLabel = configuredTranslations?.[locale.id];
    if (fallbackLabel) translations[locale.lang] = fallbackLabel;
  }

  return Object.keys(translations).length > 0 ? { translations } : {};
}

function buildPageTranslations(filePath) {
  const translations = {};
  const relativeStem = stripMarkdownExtension(relative(defaultLocaleTarget, filePath));

  for (const locale of translatedLocales) {
    const localizedPath = [".md", ".mdx"]
      .map((extension) => join(docsTarget, locale.id, `${relativeStem}${extension}`))
      .find((candidate) => existsSync(candidate));
    if (!localizedPath) continue;

    const data = readFrontmatter(localizedPath);
    const label = data.sidebar?.label ?? data.title;
    if (label) translations[locale.lang] = label;
  }

  return Object.keys(translations).length > 0 ? { translations } : {};
}

function buildDirectoryItems(dirPath, slugPrefix) {
  const entries = readdirSync(dirPath, { withFileTypes: true });
  const readme = entries.find((entry) => isReadme(entry.name));
  const readmeNode = readme ? buildPageNode(join(dirPath, readme.name), slugPrefix) : undefined;
  const childNodes = entries
    .filter((entry) => !isReadme(entry.name))
    .flatMap((entry) => {
      const entryPath = join(dirPath, entry.name);
      if (entry.isDirectory()) return [buildGroupNode(entryPath, entry.name, joinSlug(slugPrefix, entry.name))];
      if (entry.isFile() && isMarkdownFile(entry.name)) {
        return [buildPageNode(entryPath, joinSlug(slugPrefix, stripMarkdownExtension(entry.name)))];
      }
      return [];
    })
    .filter(Boolean)
    .sort(compareNodes);

  return readmeNode && !readmeNode.hidden ? [readmeNode, ...childNodes] : childNodes;
}

function buildGroupNode(dirPath, dirName, slugPrefix) {
  const readmePath = getReadmePath(dirPath);
  const readmeData = readmePath ? readFrontmatter(readmePath) : {};
  const groupConfig = groupDirectoryConfig[slugPrefix];
  const children = buildDirectoryItems(dirPath, slugPrefix);
  const childOrder = Math.min(...children.map((child) => child.order), maxOrder);

  return {
    item: {
      label: getGroupLabel(readmeData, dirName, slugPrefix),
      collapsed: true,
      items: children.map((child) => child.item),
      ...buildSidebarTranslations(dirPath, slugPrefix),
    },
    order: readmeData.sidebar?.order ?? groupConfig?.order ?? childOrder,
    sortKey: slugPrefix,
    hidden: false,
  };
}

function buildPageNode(filePath, slug) {
  const data = readFrontmatter(filePath);

  return {
    item: {
      label: data.sidebar?.label ?? data.title ?? prettySegmentLabel(basename(slug)),
      link: `/${slug}/`,
      ...buildPageTranslations(filePath),
    },
    order: data.sidebar?.order ?? maxOrder,
    sortKey: slug,
    hidden: data.sidebar?.hidden === true,
  };
}

function compareNodes(a, b) {
  if (a.order !== b.order) return a.order - b.order;
  return collator.compare(a.sortKey, b.sortKey);
}

function getGroupLabel(data, dirName, slugPrefix) {
  return (
    data.sidebar?.groupLabel ??
    data.groupLabel ??
    data.title ??
    (slugPrefix ? groupDirectoryConfig[slugPrefix]?.label : undefined) ??
    prettySegmentLabel(dirName)
  );
}

function getReadmePath(dirPath) {
  for (const fileName of ["README.md", "README.mdx"]) {
    const filePath = join(dirPath, fileName);
    if (existsSync(filePath)) return filePath;
  }
  return undefined;
}

function readFrontmatter(filePath) {
  const content = readFileSync(filePath, "utf8");
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return {};

  const data = {};
  let currentKey;

  for (const rawLine of match[1].split(/\r?\n/)) {
    if (!rawLine.trim() || rawLine.trimStart().startsWith("#")) continue;

    const nested = rawLine.match(/^ {2}([\w-]+):(?:\s*(.*))?$/);
    if (nested && currentKey) {
      data[currentKey] ??= {};
      data[currentKey][nested[1]] = parseFrontmatterValue(nested[2] ?? "");
      continue;
    }

    const topLevel = rawLine.match(/^([\w-]+):(?:\s*(.*))?$/);
    if (!topLevel) continue;

    const [, key, value = ""] = topLevel;
    if (value === "") {
      data[key] = {};
      currentKey = key;
    } else {
      data[key] = parseFrontmatterValue(value);
      currentKey = undefined;
    }
  }

  return data;
}

function parseFrontmatterValue(value) {
  const trimmed = value.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function prettySegmentLabel(segment) {
  const cleaned = segment.replace(/^\d+-/, (prefix) => `${Number.parseInt(prefix, 10)}: `);
  return cleaned
    .split("-")
    .map((word) => segmentLabelOverrides[word.toLowerCase()] ?? capitalize(word))
    .join(" ");
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function joinSlug(...parts) {
  return parts.filter(Boolean).join("/");
}

function isReadme(fileName) {
  return /^README\.mdx?$/i.test(fileName);
}

function isMarkdownFile(fileName) {
  return [".md", ".mdx"].includes(extname(fileName).toLowerCase());
}

function stripMarkdownExtension(fileName) {
  return fileName.replace(/\.mdx?$/i, "");
}

function buildTopLevelSidebar() {
  return readdirSync(defaultLocaleTarget, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const dirPath = resolve(defaultLocaleTarget, entry.name);
      const readmePath = getReadmePath(dirPath);
      if (!readmePath) return [];

      const readmeData = readFrontmatter(readmePath);
      if (readmeData.sidebar?.hidden === true) return [];

      return [
        {
          item: buildSidebarSection(entry.name),
          order: readmeData.sidebar?.order ?? maxOrder,
          sortKey: entry.name,
        },
      ];
    })
    .sort(compareNodes)
    .map((node) => node.item);
}

const sidebar = buildTopLevelSidebar();

const docsLocales = Object.fromEntries(
  sidebarLocales.map((locale) => [locale.id, { label: locale.label, lang: locale.lang }]),
);

// `@astrojs/sitemap` requires `/^[a-zA-Z-]+$/` and omits the whole sitemap on `es-419`, so strip numeric regions here
// while page heads keep exact tags.
function sitemapLanguageTag(lang: string): string {
  return lang.replace(/-\d+$/, "");
}

const localeRootRedirects = Object.fromEntries(
  sidebarLocales.map((locale) => [`/${locale.id}/`, `/${locale.id}/introduction/`]),
);

const nonDefaultLocalePatterns = (suffix: string) =>
  DOCS_LOCALES.filter((locale) => locale.id !== DEFAULT_DOCS_LOCALE_ID).map((locale) => `${locale.id}${suffix}`);

// Sitemap excludes `noindex` fallback and wiki URLs because Search Console flags submitted `noindex` pages, while
// real translations stay in.
const fallbackRoutePattern = buildFallbackRoutePattern();

function buildFallbackRoutePattern() {
  const fallbacks: string[] = [];

  // Compare normalized page ids rather than raw paths because index.md and README.mdx name the same page.
  const localePageIds = new Map(
    sidebarLocales
      .filter((locale) => locale.id !== DEFAULT_DOCS_LOCALE_ID)
      .map((locale) => [locale.id, collectPageIds(resolve(docsTarget, locale.id))]),
  );

  // Walk the default locale's tree because fallback routes are generated at build time for missing locale files.
  for (const [pageId, route] of collectPageIds(defaultLocaleTarget)) {
    for (const [localeId, pageIds] of localePageIds) {
      if (pageIds.has(pageId)) continue;
      fallbacks.push(`^/${localeId}/${route ? `${route}/` : ""}$`);
    }
  }

  // An empty alternation matches everything, so a site with no fallbacks gets a pattern that cannot.
  return new RegExp(fallbacks.length > 0 ? fallbacks.join("|") : "(?!)");
}

function collectPageIds(localeRoot: string): Map<string, string> {
  const pages = new Map<string, string>();

  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolutePath = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolutePath);
        continue;
      }
      if (!isMarkdownFile(entry.name)) continue;

      const pageId = normalizePageId(relative(localeRoot, absolutePath));
      pages.set(pageId, pageIdToRoute(pageId));
    }
  };

  walk(localeRoot);
  return pages;
}

// Bare route stubs must precede manual redirects so explicit entries win on collision, and `wiki/` stays excluded
// because it has no bare URL.
const bareRouteRedirects = Object.fromEntries(
  [...collectPageIds(defaultLocaleTarget).values()]
    .filter((route) => route !== "" && !/^wiki(\/|$)/.test(route))
    .map((route) => [`/${route}/`, `/${DEFAULT_DOCS_LOCALE_ID}/${route}/`]),
);

const isInternalOrFallbackPath = (pathname: string): boolean =>
  /\/wiki(\/|$)/.test(pathname) || fallbackRoutePattern.test(pathname);

export default defineConfig({
  site: "https://docs.tomoribot.app",
  // Avoid Astro's default port 4321 because Windows Hyper-V/WSL reserves it and EACCES skips Astro's port fallback.
  server: { port: 4600 },
  markdown: {
    processor: unified({
      remarkPlugins: [remarkHeadingIds, remarkLocaleLinks(docsTarget), [remarkMath, { singleDollarTextMath: false }]],
      rehypePlugins: [rehypeKatex],
    }),
  },
  // Astro resolves redirects before content collections (shadowing live pages), so only include moved URLs.
  redirects: {
    "/": "/en/introduction/",
    ...localeRootRedirects,
    ...bareRouteRedirects,
    ...Object.fromEntries(
      [
        ["features/knowledge/lorebooks/", "features/knowledge/memory/lorebooks/"],
        ["features/knowledge/memory/", "features/knowledge/memory/long-term-memory/"],
        ["features/knowledge/prompt-macros/", "features/prompt-macros/"],
        ["self-hosting/local-endpoints/setup-chatmock/", "self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/"],
        ["self-hosting/local-endpoints/setup-cliproxyapi/", "self-hosting/local-endpoints/proxies-and-remote-access/setup-cliproxyapi/"],
        ["self-hosting/local-endpoints/remote-access-cloudflare/", "self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/"],
        ["self-hosting/mcp-sign-in/", "self-hosting/mcp-servers/mcp-sign-in/"],
        ["self-hosting/local-endpoints/setup-slop-guard/", "self-hosting/mcp-servers/setup-slop-guard/"],
        ["self-hosting/local-endpoints/setup-local-mcp/", "self-hosting/mcp-servers/setup-local-mcp/"],
        ["self-hosting/local-endpoints/text-to-speech/irodori5/", "self-hosting/local-endpoints/text-to-speech/irodoritts/"],
      ].flatMap(([from, to]) => sidebarLocales.map((locale) => [`/${locale.id}/${from}`, `/${locale.id}/${to}`])),
    ),
    "/features/knowledge/lorebooks/": "/en/features/knowledge/memory/lorebooks/",
    "/features/knowledge/prompt-macros/": "/en/features/prompt-macros/",
    "/architecture/introduction/": "/en/introduction/",
    "/architecture/entry-point/": "/en/architecture/entry-point/",
    "/architecture/integrations/discord/message-components-v2/": "/en/architecture/integrations/discord/message-components-v2/",
    "/architecture/integrations/discord/modal-input-components/": "/en/architecture/integrations/discord/modal-input-components/",
    "/architecture/integrations/matrix/bridge/": "/en/architecture/integrations/matrix/bridge/",
    "/architecture/integrations/novelai/inpainting/": "/en/architecture/integrations/novelai/inpainting/",
    "/architecture/integrations/novelai/limitations/": "/en/architecture/integrations/novelai/limitations/",
    "/architecture/integrations/novelai/tool-calling/": "/en/architecture/integrations/novelai/limitations/",
    "/architecture/integrations/sillytavern/card-support/": "/en/architecture/integrations/sillytavern/card-support/",
    "/architecture/integrations/sillytavern/preset-system/": "/en/architecture/integrations/sillytavern/preset-system/",
    "/architecture/pipelines/chat/01-normalize-invocation/": "/en/architecture/pipelines/chat/01-normalize-invocation/",
    "/architecture/pipelines/chat/02-evaluate-admission/": "/en/architecture/pipelines/chat/02-evaluate-admission/",
    "/architecture/pipelines/chat/03-handle-disposition/": "/en/architecture/pipelines/chat/03-handle-disposition/",
    "/architecture/pipelines/chat/04-channel-lock/": "/en/architecture/pipelines/chat/04-channel-lock/",
    "/architecture/pipelines/chat/05-plan-turns/": "/en/architecture/pipelines/chat/05-plan-turns/",
    "/architecture/pipelines/chat/06-per-turn/01-build-context/": "/en/architecture/pipelines/chat/06-per-turn/01-build-context/",
    "/architecture/pipelines/chat/06-per-turn/02-create-response-sink/": "/en/architecture/pipelines/chat/06-per-turn/02-create-response-sink/",
    "/architecture/pipelines/chat/06-per-turn/03-run-generation-turn/": "/en/architecture/pipelines/chat/06-per-turn/03-run-generation-turn/",
    "/architecture/pipelines/chat/06-per-turn/04-post-turn-effects/": "/en/architecture/pipelines/chat/06-per-turn/04-post-turn-effects/",
    "/architecture/pipelines/context-build/01-preset-routing/": "/en/architecture/pipelines/context-build/01-preset-routing/",
    "/architecture/pipelines/context-build/02-native-assembly/01-prompt-items/": "/en/architecture/pipelines/context-build/02-native-assembly/01-prompt-items/",
    "/architecture/pipelines/context-build/02-native-assembly/02-server-info/": "/en/architecture/pipelines/context-build/02-native-assembly/02-server-info/",
    "/architecture/pipelines/context-build/02-native-assembly/03-server-memories/": "/en/architecture/pipelines/context-build/02-native-assembly/03-server-memories/",
    "/architecture/pipelines/context-build/02-native-assembly/04-server-emojis/": "/en/architecture/pipelines/context-build/02-native-assembly/04-server-emojis/",
    "/architecture/pipelines/context-build/02-native-assembly/05-server-stickers/": "/en/architecture/pipelines/context-build/02-native-assembly/05-server-stickers/",
    "/architecture/pipelines/context-build/02-native-assembly/06-participants/": "/en/architecture/pipelines/context-build/02-native-assembly/06-participants/",
    "/architecture/pipelines/context-build/02-native-assembly/07-short-term-memory/": "/en/architecture/pipelines/context-build/02-native-assembly/07-short-term-memory/",
    "/architecture/pipelines/context-build/02-native-assembly/07b-verbatim-tool-definitions/": "/en/architecture/pipelines/context-build/02-native-assembly/07b-verbatim-tool-definitions/",
    "/architecture/pipelines/context-build/02-native-assembly/08-rag-documents/": "/en/architecture/pipelines/context-build/02-native-assembly/08-rag-documents/",
    "/architecture/pipelines/context-build/02-native-assembly/09-conditioning/": "/en/architecture/pipelines/context-build/02-native-assembly/09-conditioning/",
    "/architecture/pipelines/context-build/02-native-assembly/10-sample-dialogues/": "/en/architecture/pipelines/context-build/02-native-assembly/10-sample-dialogues/",
    "/architecture/pipelines/context-build/02-native-assembly/11-dialogue-history/": "/en/architecture/pipelines/context-build/02-native-assembly/11-dialogue-history/",
    "/architecture/pipelines/memory/ltm/01-ltm-create/": "/en/architecture/pipelines/memory/ltm/01-ltm-create/",
    "/architecture/pipelines/memory/ltm/02-ltm-update-delete/": "/en/architecture/pipelines/memory/ltm/02-ltm-update-delete/",
    "/architecture/pipelines/memory/stm/01-passive-capture/": "/en/architecture/pipelines/memory/stm/01-passive-capture/",
    "/architecture/pipelines/memory/stm/02-summary-upgrade/": "/en/architecture/pipelines/memory/stm/02-summary-upgrade/",
    "/architecture/pipelines/provider/01-context-assembly/": "/en/architecture/pipelines/provider/01-context-assembly/",
    "/architecture/pipelines/provider/02-raw-chunk-generation/": "/en/architecture/pipelines/provider/02-raw-chunk-generation/",
    "/architecture/pipelines/provider/03-chunk-normalization/": "/en/architecture/pipelines/provider/03-chunk-normalization/",
    "/architecture/pipelines/provider/04-orchestrator-state-machine/": "/en/architecture/pipelines/provider/04-orchestrator-state-machine/",
    "/architecture/pipelines/provider/05-buffer-management/": "/en/architecture/pipelines/provider/05-buffer-management/",
    "/architecture/pipelines/provider/06-segment-normalization/": "/en/architecture/pipelines/provider/06-segment-normalization/",
    "/architecture/pipelines/provider/07-discord-delivery/": "/en/architecture/pipelines/provider/07-discord-delivery/",
    "/architecture/pipelines/tool-loop/01-stream-once/": "/en/architecture/pipelines/tool-loop/01-stream-once/",
    "/architecture/pipelines/tool-loop/02-execute-tool-call/": "/en/architecture/pipelines/tool-loop/02-execute-tool-call/",
    "/architecture/pipelines/tool-loop/03-enhanced-context-restart/": "/en/architecture/pipelines/tool-loop/03-enhanced-context-restart/",
    "/architecture/pipelines/tool-loop/04-build-result/": "/en/architecture/pipelines/tool-loop/04-build-result/",
    "/architecture/subsystems/caching/": "/en/architecture/subsystems/caching/",
    "/architecture/subsystems/command-system/": "/en/architecture/subsystems/command-system/",
    "/architecture/subsystems/cooldowns/": "/en/architecture/subsystems/cooldowns/",
    "/architecture/subsystems/database-schema/": "/en/architecture/subsystems/database-schema/",
    "/architecture/subsystems/event-system/": "/en/architecture/subsystems/event-system/",
    "/architecture/subsystems/localization/": "/en/architecture/subsystems/localization/",
    "/architecture/subsystems/logit-bias/": "/en/architecture/subsystems/logit-bias/",
    "/architecture/subsystems/multi-persona/": "/en/architecture/subsystems/multi-persona/",
    "/architecture/subsystems/persona-presets/": "/en/architecture/subsystems/persona-presets/",
    "/architecture/subsystems/prompt-snapshot/": "/en/architecture/subsystems/prompt-snapshot/",
    "/architecture/subsystems/security/": "/en/architecture/subsystems/security/",
    "/architecture/subsystems/stats-infographic/": "/en/architecture/subsystems/stats-infographic/",
    "/architecture/subsystems/status-command/": "/en/architecture/subsystems/status-command/",
    "/architecture/subsystems/strict-chat-completion/": "/en/architecture/subsystems/strict-chat-completion/",
    "/architecture/subsystems/thinking-level/": "/en/architecture/subsystems/thinking-level/",
    "/architecture/subsystems/tool-system/": "/en/architecture/subsystems/tool-system/",
    "/architecture/subsystems/utils/": "/en/architecture/subsystems/utils/",
    "/architecture/subsystems/video-generation/": "/en/architecture/subsystems/video-generation/",
    "/contributing/adding-builtin-tool/": "/en/contributing/extending/builtin-tool/",
    "/contributing/adding-db-column/": "/en/contributing/extending/db-column/",
    "/contributing/adding-event-handler/": "/en/contributing/extending/event-handler/",
    "/contributing/adding-feature-flag-tool/": "/en/contributing/extending/feature-flag-tool/",
    "/contributing/adding-env-variable/": "/en/contributing/extending/env-variable/",
    "/contributing/panel-prose-and-layout/": "/en/contributing/policies/panel-prose-and-layout/",
    "/contributing/adding-locale/locale-codes/": "/en/contributing/localization/new-locale/",
    "/contributing/adding-locale/ui-strings/": "/en/contributing/localization/new-locale/",
    "/contributing/adding-locale/seed-catalog/": "/en/contributing/localization/new-locale/",
    "/contributing/adding-locale/documentation/": "/en/contributing/localization/docs-site/",
    "/contributing/adding-locale/readme-and-repo/": "/en/contributing/localization/docs-site/",
    "/contributing/adding-locale/verification/": "/en/contributing/localization/new-locale/",
    "/en/contributing/adding-locale/locale-codes/": "/en/contributing/localization/new-locale/",
    "/en/contributing/adding-locale/ui-strings/": "/en/contributing/localization/new-locale/",
    "/en/contributing/adding-locale/seed-catalog/": "/en/contributing/localization/new-locale/",
    "/en/contributing/adding-locale/documentation/": "/en/contributing/localization/docs-site/",
    "/en/contributing/adding-locale/readme-and-repo/": "/en/contributing/localization/docs-site/",
    "/en/contributing/adding-locale/verification/": "/en/contributing/localization/new-locale/",
    "/en/contributing/adding-slash-command/": "/en/contributing/extending/slash-command/",
    "/en/contributing/adding-event-handler/": "/en/contributing/extending/event-handler/",
    "/en/contributing/adding-builtin-tool/": "/en/contributing/extending/builtin-tool/",
    "/en/contributing/adding-feature-flag-tool/": "/en/contributing/extending/feature-flag-tool/",
    "/en/contributing/adding-db-column/": "/en/contributing/extending/db-column/",
    "/en/contributing/adding-setup-module/": "/en/contributing/extending/setup-module/",
    "/en/contributing/adding-new-provider/": "/en/contributing/extending/new-provider/",
    "/en/contributing/adding-persona-preset/": "/en/contributing/extending/persona-preset/",
    "/en/contributing/adding-participant-extension/": "/en/contributing/extending/participant-extension/",
    "/en/contributing/adding-env-variable/": "/en/contributing/extending/env-variable/",
    "/en/contributing/adding-locale/": "/en/contributing/localization/new-locale/",
    "/en/contributing/docs-site-localization/": "/en/contributing/localization/docs-site/",
    "/en/contributing/docs-authoring/": "/en/contributing/localization/docs-authoring/",
    "/en/contributing/testing-db-changes/": "/en/contributing/testing/db-changes/",
    "/en/contributing/testing-chat-changes/": "/en/contributing/testing/chat-changes/",
    "/en/contributing/testing-module-mocks/": "/en/contributing/testing/module-mocks/",
    "/en/contributing/comment-policy/": "/en/contributing/policies/comments/",
    "/en/contributing/panel-prose-and-layout/": "/en/contributing/policies/panel-prose-and-layout/",
    "/en/contributing/raw-sql-boundary/": "/en/contributing/policies/raw-sql/",
    "/en/contributing/dependency-security-policy/": "/en/contributing/policies/dependency-security/",
    "/contributing/adding-new-provider/": "/en/contributing/extending/new-provider/",
    "/contributing/adding-participant-extension/": "/en/contributing/extending/participant-extension/",
    "/contributing/adding-persona-preset/": "/en/contributing/extending/persona-preset/",
    "/contributing/adding-setup-module/": "/en/contributing/extending/setup-module/",
    "/contributing/adding-slash-command/": "/en/contributing/extending/slash-command/",
    "/contributing/comment-policy/": "/en/contributing/policies/comments/",
    "/contributing/dependency-security-policy/": "/en/contributing/policies/dependency-security/",
    "/contributing/development-tasks/": "/en/contributing/development-tasks/",
    "/contributing/docs-authoring/": "/en/contributing/localization/docs-authoring/",
    "/contributing/getting-started/": "/en/contributing/getting-started/",
    "/contributing/raw-sql-boundary/": "/en/contributing/policies/raw-sql/",
    "/contributing/testing-chat-changes/": "/en/contributing/testing/chat-changes/",
    "/contributing/testing-db-changes/": "/en/contributing/testing/db-changes/",
    "/contributing/testing-module-mocks/": "/en/contributing/testing/module-mocks/",
    "/features/command-reference/": "/en/features/command-reference/",
    "/features/capabilities/scheduled-tasks/": "/en/features/capabilities/scheduled-tasks/",
    "/en/features/capabilities/tools-and-extensions/": "/en/features/capabilities/tools-and-extensions/built-in-tools/",
    "/en/features/capabilities/media-generation/": "/en/features/capabilities/media-generation/image-generation/",
    "/en/features/capabilities/voice-chat/": "/en/features/capabilities/voice-chat/setup/",
    "/features/capabilities/tools-and-extensions/": "/en/features/capabilities/tools-and-extensions/",
    "/features/capabilities/media-generation/image-generation/": "/en/features/capabilities/media-generation/image-generation/",
    "/features/capabilities/media-generation/tts-and-stt/": "/en/features/capabilities/media-generation/tts-and-stt/",
    "/features/capabilities/media-generation/video-generation/": "/en/features/capabilities/media-generation/video-generation/",
    "/features/chatting-personality/behavior-tweaking/": "/en/features/chatting-personality/behavior-tweaking/",
    "/features/chatting-personality/chatting-and-triggers/": "/en/features/chatting-personality/chatting-and-triggers/",
    "/features/chatting-personality/multiple-personas/": "/en/features/chatting-personality/multiple-personas/",
    "/features/integrations/matrix-bridge/": "/en/features/integrations/matrix-bridge/",
    "/features/integrations/sillytavern-support/": "/en/features/integrations/sillytavern-support/",
    "/features/knowledge/data-handling/": "/en/features/knowledge/data-handling/",
    "/features/knowledge/memory/": "/en/features/knowledge/memory/long-term-memory/",
    "/features/knowledge/personalization/": "/en/features/knowledge/personalization/",
    "/features/setup-administration/age-restricted-commands/": "/en/features/setup-administration/age-restricted-commands/",
    "/features/setup-administration/providers-and-models/": "/en/features/setup-administration/providers-and-models/",
    "/features/setup-administration/server-moderation/": "/en/features/setup-administration/server-moderation/",
    "/features/setup-administration/stats-and-insights/": "/en/features/setup-administration/stats-and-insights/",
    "/legal/privacy-policy/": "https://docs.tomoribot.app/en/legal/privacy-policy/",
    "/legal/terms-of-service/": "https://docs.tomoribot.app/en/legal/terms-of-service/",
    "/meet-tomori/aphel/": "/en/meet-tomori/aphel/",
    "/meet-tomori/lilya/": "/en/meet-tomori/lilya/",
    "/meet-tomori/locke/": "/en/meet-tomori/locke/",
    "/meet-tomori/nerine/": "/en/meet-tomori/nerine/",
    "/meet-tomori/rose/": "/en/meet-tomori/rose/",
    "/meet-tomori/zaya/": "/en/meet-tomori/zaya/",
    "/self-hosting/docker-compose/": "/en/self-hosting/docker-compose/",
    "/self-hosting/local-monitoring/": "/en/self-hosting/local-monitoring/",
    "/self-hosting/maintenance/": "/en/self-hosting/maintenance/",
    "/self-hosting/mcp-sign-in/": "/en/self-hosting/mcp-servers/mcp-sign-in/",
    "/self-hosting/manual-setup/": "/en/self-hosting/manual-setup/",
    "/self-hosting/safe-migration/": "/en/self-hosting/safe-migration/",
    "/self-hosting/setup-wizard/": "/en/self-hosting/setup-wizard/",
    "/self-hosting/local-endpoints/setup-chatmock/": "/en/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/",
    "/self-hosting/local-endpoints/setup-cliproxyapi/": "/en/self-hosting/local-endpoints/proxies-and-remote-access/setup-cliproxyapi/",
    "/self-hosting/local-endpoints/remote-access-cloudflare/": "/en/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/",
    "/self-hosting/local-endpoints/setup-comfyui/": "/en/self-hosting/local-endpoints/setup-comfyui/",
    "/self-hosting/local-endpoints/setup-crawl4ai/": "/en/self-hosting/local-endpoints/setup-crawl4ai/",
    "/self-hosting/local-endpoints/setup-local-llm/": "/en/self-hosting/local-endpoints/setup-local-llm/",
    "/self-hosting/local-endpoints/setup-local-mcp/": "/en/self-hosting/mcp-servers/setup-local-mcp/",
    "/self-hosting/local-endpoints/setup-searxng/": "/en/self-hosting/local-endpoints/setup-searxng/",
    "/self-hosting/local-endpoints/setup-slop-guard/": "/en/self-hosting/mcp-servers/setup-slop-guard/",
    "/self-hosting/local-endpoints/speech-to-text/koboldcpp/": "/en/self-hosting/local-endpoints/speech-to-text/koboldcpp/",
    "/self-hosting/local-endpoints/speech-to-text/whispercpp/": "/en/self-hosting/local-endpoints/speech-to-text/whispercpp/",
    "/self-hosting/local-endpoints/speech-to-text/whisperx/": "/en/self-hosting/local-endpoints/speech-to-text/whisperx/",
    "/self-hosting/local-endpoints/text-to-speech/chatterbox/": "/en/self-hosting/local-endpoints/text-to-speech/chatterbox/",
    "/self-hosting/local-endpoints/text-to-speech/irodoritts/": "/en/self-hosting/local-endpoints/text-to-speech/irodoritts/",
    "/self-hosting/local-endpoints/text-to-speech/irodori5/": "/en/self-hosting/local-endpoints/text-to-speech/irodoritts/",
    "/self-hosting/local-endpoints/text-to-speech/qwen3tts/": "/en/self-hosting/local-endpoints/text-to-speech/qwen3tts/",
    "/wiki/refactor-record/": "/en/wiki/refactor-record/",
    "/wiki/threat-models/": "/en/wiki/threat-models/",
    "/introduction/quickstart/": "/en/introduction/quickstart/",
    "/features/chatting-and-triggers": "/en/features/chatting-personality/chatting-and-triggers/",
    "/features/multiple-personas": "/en/features/chatting-personality/multiple-personas/",
    "/features/behavior-tweaking": "/en/features/chatting-personality/behavior-tweaking/",
    "/features/memory": "/en/features/knowledge/memory/long-term-memory/",
    "/features/personalization": "/en/features/knowledge/personalization/",
    "/features/data-handling": "/en/features/knowledge/data-handling/",
    "/features/tools-and-extensions": "/en/features/capabilities/tools-and-extensions/",
    "/features/scheduled-tasks": "/en/features/capabilities/scheduled-tasks/",
    "/features/media-generation": "/en/features/capabilities/media-generation/",
    "/features/media-generation/image-generation": "/en/features/capabilities/media-generation/image-generation/",
    "/features/media-generation/video-generation": "/en/features/capabilities/media-generation/video-generation/",
    "/features/media-generation/tts-and-stt": "/en/features/capabilities/media-generation/tts-and-stt/",
    "/features/providers-and-models": "/en/features/setup-administration/providers-and-models/",
    "/features/server-moderation": "/en/features/setup-administration/server-moderation/",
    "/features/age-restricted-commands": "/en/features/setup-administration/age-restricted-commands/",
    "/features/stats-and-insights": "/en/features/setup-administration/stats-and-insights/",
    "/features/matrix-bridge": "/en/features/integrations/matrix-bridge/",
    "/features/sillytavern-support": "/en/features/integrations/sillytavern-support/",
    "/features/chatting-personality/": "/en/features/",
    "/features/knowledge/": "/en/features/",
    "/features/capabilities/": "/en/features/",
    "/features/setup-administration/": "/en/features/",
    "/features/integrations/": "/en/features/",
    "/en/features/chatting-personality/": "/en/features/",
    "/en/features/knowledge/": "/en/features/",
    "/en/features/capabilities/": "/en/features/",
    "/en/features/setup-administration/": "/en/features/",
    "/en/features/integrations/": "/en/features/",
    "/features/integrations/pluralkit-support/": "/en/features/integrations/message-proxy-support/#pluralkit",
    "/features/integrations/pluralbuddy-support/": "/en/features/integrations/message-proxy-support/#pluralbuddy",
    "/en/features/integrations/pluralkit-support/": "/en/features/integrations/message-proxy-support/#pluralkit",
    "/en/features/integrations/pluralbuddy-support/": "/en/features/integrations/message-proxy-support/#pluralbuddy",
    "/features/integrations/novelai-text/": "/en/features/integrations/novelai/",
    "/en/features/integrations/novelai-text/": "/en/features/integrations/novelai/",
  },

  // Vite resolves symlinked ../../docs MDX imports outside apps/docs node_modules, and resolve.preserveSymlinks breaks
  // Bun's .bun/ store, so alias the component entrypoint explicitly.
  vite: {
    resolve: {
      alias: [
        // Exact-match regex prevents rewriting Starlight's internal "@astrojs/starlight/components/*" subpaths.
        {
          find: /^@astrojs\/starlight\/components$/,
          replacement: resolve(__dirname, "node_modules/@astrojs/starlight/components.ts"),
        },
        // Explicit alias lets .astro components import the shared locale table because it lives outside this project root.
        {
          find: /^@docs-locales$/,
          replacement: resolve(__dirname, "../../src/constants/docsLocales.ts"),
        },
      ],
    },
  },
  integrations: [
    // Listed before starlight so it skips its own sitemap (requiring i18n here and filtering out noindex URLs).
    sitemap({
      i18n: {
        defaultLocale: DEFAULT_DOCS_LOCALE_ID,
        locales: Object.fromEntries(sidebarLocales.map((locale) => [locale.id, sitemapLanguageTag(locale.lang)])),
      },
      filter: (page) => !isInternalOrFallbackPath(new URL(page).pathname),
      serialize: (item) => ({ ...item, lastmod: lastmodByPath.get(new URL(item.url).pathname) }),
    }),
    starlight({
      title: "TomoriBot",
      markdown: {
        processedDirs: ["../../docs"],
      },
      // Every locale (including the default) must stay here so Starlight builds routes; routeData.ts strips fallback
      // alternates.
      defaultLocale: DEFAULT_DOCS_LOCALE_ID,
      locales: docsLocales,
      description:
        "Documentation for TomoriBot, a self-hostable AI Discord bot with persistent memory, multiple personas, media generation, and multi-provider LLM support.",
      plugins: [
        starlightLlmsTxt({
          // The agent-facing sets stay English: `starlight-llms-txt` selects the default locale's
          // entries only, and `scripts/checkLlmsOutput.ts` fails the build if that ever changes.
          details:
            "AI agents should begin with the [Introduction](https://docs.tomoribot.app/en/introduction/) and [Features](https://docs.tomoribot.app/en/features/) indexes. For a specific question, fetch the smallest relevant page instead of a combined documentation set; common starting points are [Tools & Extensions](https://docs.tomoribot.app/en/features/capabilities/tools-and-extensions/built-in-tools/), [Memory](https://docs.tomoribot.app/en/features/knowledge/memory/long-term-memory/), [Inside the Prompt](https://docs.tomoribot.app/en/features/knowledge/inside-the-prompt/), and [Providers & Models](https://docs.tomoribot.app/en/features/setup-administration/providers-and-models/). Current runtime capability reports and assembled context override general documentation. Contributor, architecture, self-hosting, and other public pages remain available for deeper investigation. Internal wiki pages are intentionally omitted from every machine-readable documentation set.",
          exclude: [
            ...nonDefaultLocalePatterns("/**"),
            "en/wiki",
            "en/wiki/**",
            "en/architecture/**",
            "en/contributing/**",
            "en/self-hosting/**",
            "en/meet-tomori/**",
            "en/legal/**",
          ],
          excludeFull: ["en/wiki", "en/wiki/**", ...nonDefaultLocalePatterns("/wiki"), ...nonDefaultLocalePatterns("/wiki/**")],
          promote: ["en/introduction/**", "en/features/**"],
          demote: ["en/architecture/**", "en/contributing/**"],
          customSets: [
            {
              label: "TomoriBot introduction and features",
              description: "the emphasized, user-facing self-knowledge source for TomoriBot",
              paths: ["en/introduction/**", "en/features/**"],
            },
            {
              label: "Self-hosting and public reference",
              description: "secondary deployment, project, and legal documentation",
              paths: ["en/self-hosting/**", "en/meet-tomori/**", "en/legal/**"],
            },
            {
              label: "Contributor and architecture documentation",
              description: "developer implementation guides and code-level architecture references for TomoriBot",
              paths: ["en/contributing/**", "en/architecture/**"],
            },
          ],
        }),
      ],
      routeMiddleware: "./src/routeData.ts",
      favicon: "/favicon.ico",
      head: [
        {
          tag: "meta",
          attrs: { property: "og:image", content: "https://docs.tomoribot.app/img/social-banner.png" },
        },
        {
          tag: "meta",
          attrs: { property: "og:image:width", content: "1200" },
        },
        {
          tag: "meta",
          attrs: { property: "og:image:height", content: "630" },
        },
        {
          tag: "meta",
          attrs: {
            property: "og:image:alt",
            content: "TomoriBot | Open-Source AI Agent & Roleplay Bot for Discord",
          },
        },
        {
          tag: "meta",
          attrs: { name: "twitter:card", content: "summary_large_image" },
        },
        {
          tag: "link",
          attrs: { rel: "icon", type: "image/x-icon", href: "/favicon.ico", sizes: "any" },
        },
        {
          // Browsers that support SVG favicons (Chrome, Firefox) prefer this over the
          // PNG/ICO fallbacks below, so it must come first in document order.
          tag: "link",
          attrs: { rel: "icon", type: "image/svg+xml", href: "/tomoricon.svg" },
        },
        {
          tag: "link",
          attrs: { rel: "icon", type: "image/png", href: "/tomoricon.png" },
        },
        {
          // iOS ignores SVG apple-touch-icons, so this must stay a raster PNG.
          tag: "link",
          attrs: { rel: "apple-touch-icon", href: "/tomoricon.png" },
        },
      ],
      customCss: ["/src/styles/custom.css"],
      // SiteTitle renders /tomoricon.svg as a plain <img> because Starlight's logo config expects a Vite-imported image
      // object.
      components: {
        SiteTitle: "./src/components/SiteTitle.astro",
        MarkdownContent: "./src/components/MarkdownContent.astro",
        SocialIcons: "./src/components/SocialIcons.astro",
      },
      // Ko-fi lives in SocialIcons.astro rather than here because Starlight's social icon enum excludes it.
      social: [
        { icon: "github", label: "GitHub", href: "https://github.com/Bredrumb/TomoriBot" },
        { icon: "discord", label: "Discord", href: "https://discord.gg/bjCfHm9QsB" },
        { icon: "patreon", label: "Patreon", href: "https://www.patreon.com/cw/tomoribot" },
      ],
      sidebar,
    }),
  ],
});
