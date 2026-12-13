import type { ToolContext } from "@/types/tool/interfaces";
import { sendToolProgressNotice, toolNoticeParameter } from "@/utils/discord/toolProgressNotice";
import { redactLogString } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";

const fetchPageTracker = new Map<string, { url: string; page: number }>();
const FETCH_PAGE_TRACKER_MAX_SIZE = 500;

function trimFetchPageTracker(): void {
  if (fetchPageTracker.size <= FETCH_PAGE_TRACKER_MAX_SIZE) return;
  const excess = fetchPageTracker.size - FETCH_PAGE_TRACKER_MAX_SIZE;
  let i = 0;
  for (const key of fetchPageTracker.keys()) {
    if (i++ >= excess) break;
    fetchPageTracker.delete(key);
  }
}

export async function sendFetchProgressNotice(
  context: ToolContext,
  url: string,
  label: string,
  startIndex?: number,
): Promise<void> {
  const target = URL.parse(url);
  if (!target || (target.protocol !== "https:" && target.protocol !== "http:")) return;

  const channelId = context.channel.id;
  const tracked = fetchPageTracker.get(channelId);
  let page = 1;
  if (tracked && tracked.url === url) {
    page = tracked.page + 1;
  }
  fetchPageTracker.set(channelId, { url, page });
  trimFetchPageTracker();

  const address = target.origin + target.pathname;
  const baseDescription = localizer(context.locale, "tools.fetch.reading_description", {
    url: redactLogString(address + target.search + target.hash),
  });
  const offsetLine =
    startIndex && startIndex > 0
      ? localizer(context.locale, "tools.fetch.reading_offset_line", {
          start_index: startIndex.toLocaleString(),
        })
      : "";
  const description = [baseDescription, offsetLine].filter((part) => part.length > 0).join("\n");

  await sendToolProgressNotice(
    context,
    "web_fetch",
    {
      titleKey: page > 1 ? "tools.fetch.reading_title_page" : "tools.fetch.fetch_url_title",
      titleVars: page > 1 ? { page: String(page) } : undefined,
      minimalTitle: {
        titleKey: page > 1 ? "tools.fetch.reading_url_title_page" : "tools.fetch.reading_url_title",
        titleVars: { page, url: toolNoticeParameter(address) },
      },
      description,
      footerKey: "tools.fetch.reading_footer",
    },
    label,
  );
}
