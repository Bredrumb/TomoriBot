import { describe, expect, it } from "bun:test";
import { collectDefaultInvariantViolations, collectSmartestInvariantViolations } from "@/db/seed/catalog/modelSeed";

describe("collectDefaultInvariantViolations", () => {
  it("allows zero defaults when every row in the group is deprecated", () => {
    expect(
      collectDefaultInvariantViolations("image_diffusion_models", "nvidia", [
        { codename: "black-forest-labs/flux.1-dev", isDeprecated: true },
        { codename: "stabilityai/stable-diffusion-3-medium", isDeprecated: true },
      ]),
    ).toEqual([]);
  });

  it("rejects a deprecated default even when every row in the group is deprecated", () => {
    const violations = collectDefaultInvariantViolations("image_diffusion_models", "nvidia", [
      { codename: "black-forest-labs/flux.1-dev", isDefault: true, isDeprecated: true },
    ]);

    expect(violations).toHaveLength(1);
  });

  it("still requires an active default when any row in the group is active", () => {
    expect(
      collectDefaultInvariantViolations("image_diffusion_models", "nvidia", [
        { codename: "active-model" },
        { codename: "retired-model", isDeprecated: true },
      ]),
    ).toHaveLength(1);
  });
});

describe("collectSmartestInvariantViolations", () => {
  it("reports one violation when two active models are marked smartest", () => {
    const violations = collectSmartestInvariantViolations("llms", "google", [
      { isSmartest: true },
      { isSmartest: true },
      { isSmartest: true, isDeprecated: true },
    ]);

    expect(violations).toHaveLength(1);
  });
});
