import { statRepository } from "@/utils/db/repositories/StatRepository";
import type { SpeechTargetResult, TranscriptionTarget } from "@/utils/provider/speechEndpointResolver";

export type SpeechSurface = "text" | "voice_call";

export function recordSpeechRequest(
  metric: "speech_synthesized" | "speech_transcribed",
  surface: SpeechSurface,
  target: SpeechTargetResult | TranscriptionTarget,
  scope: { serverId: number; userId?: number | null },
): void {
  if (scope.userId == null) return;
  // Custom endpoints count by API style because their model names are typed by users and have held pasted API keys.
  const route = target.kind === "custom-endpoint" ? target.endpoint.api_style : target.model.codename;
  statRepository.recordStat({
    serverId: scope.serverId,
    userId: scope.userId,
    metric,
    metricKey: `${surface}:${route}`,
  });
}
