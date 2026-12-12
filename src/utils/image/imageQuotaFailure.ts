import type { ToolResult } from "@/types/tool/interfaces";
import type { ImageQuotaClaim } from "@/utils/quota/imageQuotaManager";
import { localizer } from "@/utils/text/localizer";

export function imageQuotaFailure(locale: string, quotaCheck: ImageQuotaClaim): ToolResult {
  const hours = quotaCheck.resetTime ? Math.ceil((quotaCheck.resetTime.getTime() - Date.now()) / 3_600_000) : null;
  const resetInfo =
    hours === null
      ? ""
      : hours < 24
        ? localizer(locale, "tools.generate_image.quota_resets_in_hours", { hours: String(hours) })
        : localizer(locale, "tools.generate_image.quota_resets_in_days", { days: String(Math.ceil(hours / 24)) });
  const key =
    quotaCheck.reason === "user_quota_exceeded"
      ? "tools.generate_image.user_quota_exceeded"
      : quotaCheck.reason === "serverwide_quota_exceeded"
        ? "tools.generate_image.serverwide_quota_exceeded"
        : "tools.generate_image.quota_exceeded_generic";
  const message = localizer(locale, key, { reset_info: resetInfo });
  return { success: false, error: message, message };
}
