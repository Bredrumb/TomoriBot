import type { PanelReceipt } from "@/types/discord/panel";
import { type AccentColorInput, resolveStatusTone } from "@/utils/discord/ui/statusTitle";
import { log } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";

function logDeliveredError(label: string, metadata: Record<string, unknown>): void {
  try {
    log.warn(`Discord UI error ${label}`, undefined, { errorType: "DiscordErrorNotice", metadata }, { retain: true });
  } catch {
    // A logging failure after Discord accepted the reply must never trigger a second send.
  }
}

export function logDiscordErrorNotice(
  locale: string,
  notice: { color?: AccentColorInput | null; titleKey?: string; descriptionKey?: string },
  destination: { interactionId: string } | { channelDiscId: string },
): void {
  if (resolveStatusTone(notice.color) !== "error") return;

  const { titleKey, descriptionKey } = notice;
  const key = titleKey ?? descriptionKey;
  if (!key) return;
  logDeliveredError(`[${key}] ${localizer("en-US", key)}`, { locale, titleKey, descriptionKey, ...destination });
}

export function panelReceiptFields(target: unknown, receipt: PanelReceipt, locale: string) {
  const customId = typeof target === "object" && target !== null && "customId" in target ? target.customId : undefined;
  const namespace = typeof customId === "string" ? (customId.split(":")[0] ?? "unknown") : "unknown";
  return {
    locale,
    tone: receipt.tone,
    reason: receipt.reason ?? `${namespace}_${receipt.tone}`,
    namespace,
    ...(receipt.action ? { action: receipt.action } : {}),
  };
}

export function logPanelErrorReceipt(target: unknown, receipt: PanelReceipt | undefined, locale: string): void {
  if (receipt?.tone !== "error") return;
  const fields = panelReceiptFields(target, receipt, locale);
  const interactionId = typeof target === "object" && target !== null && "id" in target ? target.id : undefined;
  logDeliveredError(`[${fields.reason}]`, { ...fields, interactionId });
}
