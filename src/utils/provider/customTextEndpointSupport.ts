import { z } from "zod";
import type { CustomEndpointRow } from "@/types/db/schema";

export const TEXT_REQUEST_FORMATS = ["chat-completions", "responses"] as const;
export const textRequestFormatSchema = z.enum(TEXT_REQUEST_FORMATS);
export type TextRequestFormat = z.infer<typeof textRequestFormatSchema>;

export function readTextRequestFormat(
  endpoint: Pick<CustomEndpointRow, "api_style" | "extra_config">,
): TextRequestFormat {
  if (endpoint.api_style !== "openai-compatible") return "chat-completions";
  return textRequestFormatSchema.default("chat-completions").parse(endpoint.extra_config.text_request_format);
}

export function customTextBasePath(path: string): string {
  return path.replace(/\/+$/, "").replace(/\/(?:chat\/completions|responses)$/i, "");
}

export function customTextUrl(base: string, format: TextRequestFormat): string {
  const url = new URL(base);
  url.pathname = customTextBasePath(url.pathname) + (format === "responses" ? "/responses" : "/chat/completions");
  return url.toString();
}
