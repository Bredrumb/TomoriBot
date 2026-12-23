import { mapWithConcurrency } from "@/utils/async/bounded";

export const LOW_RESOURCE_LIMITS = { checks: 4, testLanes: 2 } as const;

export function isLowResourceMode(group: keyof typeof LOW_RESOURCE_LIMITS): boolean {
  return (
    process.env.TOMORI_VL_LOW_RESOURCE_MODE === "true" &&
    (group === "checks" || process.env.TOMORI_VL_TEST_RUN === "true")
  );
}

export function runValidationTasks<T>(
  group: keyof typeof LOW_RESOURCE_LIMITS,
  tasks: readonly (() => Promise<T>)[],
): Promise<T[]> {
  const limit = isLowResourceMode(group) ? LOW_RESOURCE_LIMITS[group] : Math.max(1, tasks.length);
  return mapWithConcurrency(tasks, limit, (run) => run());
}
