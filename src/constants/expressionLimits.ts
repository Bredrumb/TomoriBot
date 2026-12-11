import { z } from "zod";

// The variable keeps its released name although it now counts only stored files.
export const MAX_STORED_CUSTOM_EXPRESSIONS_PER_SERVER = z.coerce
  .number()
  .int()
  .positive()
  .catch(20)
  .parse(process.env.MAX_CUSTOM_EXPRESSIONS_PER_SERVER ?? 20);

// This bounds prompt size rather than storage, because every link a persona may use is listed in each reply.
export const MAX_LINK_CUSTOM_EXPRESSIONS_PER_SERVER = 40;

export function customExpressionLimit(deliveryKind: "link" | "stored"): number {
  return deliveryKind === "link" ? MAX_LINK_CUSTOM_EXPRESSIONS_PER_SERVER : MAX_STORED_CUSTOM_EXPRESSIONS_PER_SERVER;
}
