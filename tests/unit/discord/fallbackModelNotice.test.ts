import { beforeAll, describe, expect, it } from "bun:test";
import type { ButtonInteraction } from "discord.js";
import type { LlmRow, TomoriState } from "@/types/db/schema";
import type { ToolContext } from "@/types/tool/interfaces";
import { CONFIG_FALLBACK_SLOT_COUNT } from "@/utils/discord/configPanelCatalog";
import {
  type FallbackNotice,
  type FallbackNoticeAttempt,
  renderFallbackDetails,
  resolveFallbackSlot,
} from "@/utils/discord/fallbackModelNotice";
import { buildTextDisplayModal, TEXT_DISPLAY_LIMIT } from "@/utils/discord/textDisplayModal";
import { getDiscordTextLength } from "@/utils/text/discordTextLimits";
import { initializeLocalizer } from "@/utils/text/localizer";
import { collectCaseFailures, localizedCopy, RUNTIME_LOCALES } from "../../helpers/localeCases";

beforeAll(initializeLocalizer);

// A personal route and the server route each try a lead plus every fallback slot, and the model that answers is not a
// failure.
const WORST_CASE_FAILURES = 2 * (1 + CONFIG_FALLBACK_SLOT_COUNT) - 1;
// Matches the codename cap /providers and /personal providers enforce when a model is added.
const MAX_MODEL_CODENAME_CHARS = 200;

function viewer(userId: string): ButtonInteraction {
  return { user: { id: userId } } as unknown as ButtonInteraction;
}

function failure(model: string, detail: string, ownerId: string): FallbackNoticeAttempt {
  return {
    modelCodename: model,
    errorDetail: "rate_limit (429)",
    fullError: {
      detail,
      access: {
        canOpen: (interaction) => interaction.user.id === ownerId,
        deniedKey: "genai.error_detail.personal_only",
      },
    },
  };
}

function notice(failures: FallbackNoticeAttempt[]): FallbackNotice {
  return { slot: 1, successModelCodename: "answering-model", failures, offerPersonalFallbackOptOut: true };
}

function makeLlm(id: number, codename: string): LlmRow {
  return { llm_id: id, llm_codename: codename, llm_provider: "google" } as unknown as LlmRow;
}

function makeContext(fallbackModels: LlmRow[]): ToolContext {
  return {
    tomoriState: {
      server_id: 1,
      fallback_chain: fallbackModels.map((model) => ({ kind: "llm" as const, model })),
    } as unknown as TomoriState,
  } as unknown as ToolContext;
}

describe("fallback receipt slot", () => {
  it("names the configured slot of a fallback that answered", () => {
    const [first, second] = [makeLlm(2, "fallback-a"), makeLlm(3, "fallback-b")];

    expect(resolveFallbackSlot(makeContext([first, second]), second)).toBe(2);
  });

  it("names the route's lead rather than a slot for a model outside the fallback list", () => {
    // When the server lead answers after a personal fallback fails, it holds no slot in the
    // server fallback list, so reporting the failure count would name a nonexistent receipt slot.
    const context = makeContext([makeLlm(2, "server-fallback")]);

    expect(resolveFallbackSlot(context, makeLlm(1, "server-primary"))).toBe(1);
  });

  it("still names a configured slot when several attempts failed before it", () => {
    const context = makeContext([makeLlm(2, "server-fallback")]);

    expect(resolveFallbackSlot(context, makeLlm(2, "server-fallback"))).toBe(1);
  });
});

describe("fallback details modal", () => {
  const OVERSIZED = `HTTP 400: ${JSON.stringify({ error: { message: "x".repeat(20_000) } })}`;
  // The odd prefix length matters because it makes a raw 4,000-unit slice cut an emoji between its surrogate halves.
  const ASTRAL = `pp ${JSON.stringify({ error: "😀".repeat(5_000) })}`;
  const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  const fenceCount = (text: string) => text.split("```").length - 1;
  const modelName = (length: number, index: number) => `${"m".repeat(length - 3)}${String(index + 1).padStart(3, "0")}`;

  function sentText({ title, content }: { title: string; content: string }): string {
    const { components } = buildTextDisplayModal({ customId: "fallback_details_modal", title, content }).toJSON();
    expect(components).toHaveLength(1);
    return (components[0] as { content: string }).content;
  }

  it("adds each failed model's full error only for viewers its credential owner rule admits", () => {
    const details = notice([
      failure("personal-model", "personal-upstream-body", "owner"),
      failure("server-model", "server-upstream-body", "admin"),
    ]);

    const owner = renderFallbackDetails("en-US", details, viewer("owner")).content;
    const bystander = renderFallbackDetails("en-US", details, viewer("bystander")).content;

    expect(owner).toContain("personal-upstream-body");
    expect(owner).not.toContain("server-upstream-body");
    expect(bystander).not.toContain("upstream-body");
    expect(fenceCount(bystander)).toBe(0);
  });

  it("sends one valid text display within Discord's modal total for every locale, name length, and failure count", () => {
    const cases = collectCaseFailures();
    for (const locale of RUNTIME_LOCALES) {
      for (const [kind, detail] of Object.entries({ plain: OVERSIZED, astral: ASTRAL })) {
        for (const nameLength of [12, MAX_MODEL_CODENAME_CHARS]) {
          for (const count of [1, 2, 5, WORST_CASE_FAILURES]) {
            for (const presser of ["owner", "bystander"]) {
              cases.check(`${locale} ${kind} name=${nameLength} failures=${count} ${presser}`, () => {
                const failures = Array.from({ length: count }, (_, index) =>
                  failure(modelName(nameLength, index), detail, "owner"),
                );
                const sent = sentText(renderFallbackDetails(locale, notice(failures), viewer(presser)));

                expect(getDiscordTextLength(sent)).toBeLessThanOrEqual(TEXT_DISPLAY_LIMIT);
                expect(fenceCount(sent) % 2).toBe(0);
                expect(sent).not.toMatch(LONE_SURROGATE);
                expect(fenceCount(sent) > 0).toBe(presser === "owner");
              });
            }
          }
        }
      }
    }
    cases.expectNoFailures();
  });

  it("keeps the earliest full errors when the latest ones no longer fit", () => {
    const failures = Array.from({ length: WORST_CASE_FAILURES }, (_, index) =>
      failure(modelName(MAX_MODEL_CODENAME_CHARS, index), OVERSIZED, "owner"),
    );
    const heading = (index: number) =>
      localizedCopy("en-US", "genai.fallback_used_full_error_heading", {
        index: index + 1,
        model: `\`${modelName(MAX_MODEL_CODENAME_CHARS, index)}\``,
      });

    const sent = sentText(renderFallbackDetails("en-US", notice(failures), viewer("owner")));

    expect(sent).toContain(heading(0));
    expect(sent).not.toContain(heading(WORST_CASE_FAILURES - 1));
  });

  it("gives a short error all it needs and the leftover budget to a long one", () => {
    const shortDetail = "HTTP 429: rate limited, retry in 20s";
    const sent = sentText(
      renderFallbackDetails(
        "en-US",
        notice([failure("short-model", shortDetail, "owner"), failure("long-model", OVERSIZED, "owner")]),
        viewer("owner"),
      ),
    );

    expect(sent).toContain(shortDetail);
    expect(sent.slice(sent.indexOf("```json")).length).toBeGreaterThan(TEXT_DISPLAY_LIMIT / 2);
  });
});
