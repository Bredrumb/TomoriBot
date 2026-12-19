import { parseIntegerEnvFlag } from "@/utils/misc/envFlags";

export const TOOL_EXECUTION_TIMEOUT_MS = parseIntegerEnvFlag(process.env.TOOL_EXECUTION_TIMEOUT_MS, 300000, 10000);
