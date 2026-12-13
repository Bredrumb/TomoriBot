import { z } from "zod";

export const MAX_STORED_CUSTOM_EXPRESSIONS_PER_SERVER = z.coerce
  .number()
  .int()
  .positive()
  .catch(20)
  .parse(process.env.MAX_CUSTOM_EXPRESSIONS_PER_SERVER ?? 20);

// The cap limits prompt size because each reply prompt lists every link available to the persona.
export const MAX_LINK_CUSTOM_EXPRESSIONS_PER_SERVER = 40;

export function customExpressionLimit(deliveryKind: "link" | "stored"): number {
  return deliveryKind === "link" ? MAX_LINK_CUSTOM_EXPRESSIONS_PER_SERVER : MAX_STORED_CUSTOM_EXPRESSIONS_PER_SERVER;
}
