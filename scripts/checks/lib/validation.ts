import { mapWithConcurrency } from "@/utils/async/bounded";

export function isLowResourceMode(): boolean {
  return process.env.TOMORI_VL_LOW_RESOURCE_MODE === "true";
}

export function runValidationTasks<T>(tasks: readonly (() => Promise<T>)[]): Promise<T[]> {
  const limit = isLowResourceMode() ? 1 : Math.max(1, tasks.length);
  return mapWithConcurrency(tasks, limit, (run) => run());
}
