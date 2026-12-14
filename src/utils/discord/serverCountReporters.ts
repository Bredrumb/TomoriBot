import { log } from "@/utils/misc/logger";

export interface ServerCountReport {
  botUserId: string;
  serverCount: number;
}

export type ServerCountReporter = (report: ServerCountReport) => Promise<void>;

const reporters = new Set<ServerCountReporter>();

/** @public Release-only `src/modules/topgg/statsReporter.ts` registers the Top.gg poster through this. */
export function registerServerCountReporter(reporter: ServerCountReporter): () => void {
  reporters.add(reporter);
  return () => {
    reporters.delete(reporter);
  };
}

export function reportServerCount(report: ServerCountReport): void {
  for (const reporter of reporters) {
    reporter(report).catch((error: unknown) => {
      log.warn("Server count reporter failed", {
        errorType: "ServerCountReporterError",
        metadata: { error },
      });
    });
  }
}
