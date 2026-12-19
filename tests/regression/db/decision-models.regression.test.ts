import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as capabilities from "@/utils/provider/providerCapabilityResolver";
import { OpenrouterProvider } from "@/providers/openrouter/openrouterProvider";
import { callOpenRouterDecisions } from "@/providers/openrouter/openrouterDecisions";
import { GoogleProvider } from "@/providers/google/googleProvider";
import { callGoogleDecisions } from "@/providers/google/googleDecisions";
import {
  currentProviderUsageContext,
  ProviderRequestDeniedError,
  registerProviderUsageReporter,
  type ProviderUsageReport,
} from "@/utils/provider/providerUsage";
import { decisionSections } from "@/db/seed/catalog/models";
import { llmModelRepo, llmProviderRepo } from "@/utils/db/repositories";
import { callDecisionsForProvider, loadDecisionModelsForScope } from "@/providers/utils/providerFeatureExecutors";
import { loadProviderModelChoices } from "@/utils/provider/modelCatalog";
import { findProviderOption, registerProviderOption } from "@/utils/provider/providerOptionRegistry";
import { resolveMatcherBackend } from "@/modules/natural-nudges/runtime/matcher";
import { registerCustomEndpoint } from "@/utils/provider/customEndpointService";
import { createPersona, createServerConfig } from "../../helpers/fixtures";
import { resetRepository } from "@/utils/db/repositories/ResetRepository";
import { initializeDatabase } from "@/utils/db/initializeDatabase";
import { splitSqlStatements } from "@/utils/db/sqlSplitter";
import { encryptApiKey } from "@/utils/security/crypto";
import { insertFixtures } from "./setup/fixtures";
import { DB_TESTS_AVAILABLE, executeTestSqlFile, setupTestDb, testSql } from "./setup/testDb";

describe.skipIf(!DB_TESTS_AVAILABLE)("Decision model persistence", () => {
  let serverId: number;
  let userId: number;
  beforeAll(async () => {
    await setupTestDb();
    await executeTestSqlFile("src/db/migrations/098_decision_models.sql");
    ({ serverId, userId } = await insertFixtures(testSql));
  });

  afterAll(async () => {
    await executeTestSqlFile("src/db/migrations/102_hosted_speech_models.sql");
    await executeTestSqlFile("src/db/migrations/133_hosted_transcription_models.sql");
    await executeTestSqlFile("src/db/migrations/139_api_key_activity.sql");
    await executeTestSqlFile("src/db/migrations/151_elevenlabs_provider.sql");
    await executeTestSqlFile("src/db/migrations/162_zonos_voice_samples.sql");
    await executeTestSqlFile("src/db/migrations/901_subscription_speech_selections.sql");
    await executeTestSqlFile("src/db/migrations/903_subscription_credential_retention.sql");
  });

  async function runDecisionRollback(): Promise<void> {
    const statements = splitSqlStatements(await Bun.file("src/db/migrations/098_decision_models.down.sql").text());
    // The production rollback runner does not wrap these statements in a transaction.
    for (const statement of statements) await testSql.unsafe(statement);
    await testSql`DELETE FROM schema_migrations WHERE name = '098_decision_models'`;
  }

  it("downgrades unused Decision models and restores them on startup", async () => {
    const [before] = await testSql<Array<{ response_reviewer_prompt: string | null; llm_id: number | null }>>`
      SELECT scc.response_reviewer_prompt, smc.llm_id FROM server_chat_configs scc
      JOIN server_model_configs smc USING (server_id) WHERE scc.server_id = ${serverId}
    `;
    const fixturePrompt = "Keep the fictional persona's quiet voice.";
    try {
      await testSql`UPDATE server_chat_configs SET response_reviewer_prompt = ${fixturePrompt} WHERE server_id = ${serverId}`;
      await runDecisionRollback();
      const [tables] = await testSql<Array<{ decision_models: string | null }>>`
        SELECT to_regclass('decision_models')::text AS decision_models
      `;
      expect(tables?.decision_models).toBeNull();
      const columns = await testSql`
        SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema()
          AND table_name = 'scoped_model_registrations' AND column_name = 'decision_model_id'
      `;
      expect(columns).toHaveLength(0);
      const [constraint] = await testSql<Array<{ definition: string }>>`
        SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'scoped_model_registrations'::regclass AND conname = 'scoped_model_registrations_check1'
      `;
      expect(constraint?.definition).toContain(
        "num_nonnulls(llm_id, embedding_model_id, diffusion_model_id, video_model_id) = 1",
      );
      const [after] = await testSql`
        SELECT scc.response_reviewer_prompt, smc.llm_id FROM server_chat_configs scc
        JOIN server_model_configs smc USING (server_id) WHERE scc.server_id = ${serverId}
      `;
      expect(after).toEqual({ ...before, response_reviewer_prompt: fixturePrompt });
    } finally {
      await initializeDatabase({ client: testSql, includeRag: false });
      await testSql`UPDATE server_chat_configs SET response_reviewer_prompt = ${before.response_reviewer_prompt} WHERE server_id = ${serverId}`;
    }
    const [restored] = await testSql<Array<{ decision_models: string | null }>>`
      SELECT to_regclass('decision_models')::text AS decision_models
    `;
    expect(restored?.decision_models).toBe("decision_models");
  });

  it("replays the migration without losing registrations and isolates owners and text catalogs", async () => {
    const id = await llmModelRepo.upsertDecisionModel({
      provider: "openrouter",
      codename: "fixture-decision",
      inputTokenLimit: 8192,
    });
    const registration = await llmProviderRepo.upsertDecisionModelRegistration({ serverId, decisionModelId: id });
    expect(registration).not.toBeNull();
    await expect(runDecisionRollback()).rejects.toThrow();
    expect(await llmProviderRepo.upsertDecisionModelRegistration({ serverId, decisionModelId: id })).toEqual(
      registration,
    );
    await executeTestSqlFile("src/db/migrations/098_decision_models.sql");
    const owned = await llmModelRepo.loadAvailableDecisionModels("openrouter", false, {
      kind: "server",
      ownerId: serverId,
    });
    expect(owned.map((model) => model.decision_model_id)).toContain(id);
    const personal = await llmModelRepo.loadAvailableDecisionModels("openrouter", false, {
      kind: "personal",
      ownerId: userId,
    });
    expect(personal.map((model) => model.decision_model_id)).not.toContain(id);
    expect(
      (
        await llmModelRepo.loadAvailableModelsForProvider("openrouter", false, { kind: "server", ownerId: serverId })
      )?.some((model) => model.llm_codename === "fixture-decision"),
    ).toBe(false);
    expect(
      await llmProviderRepo.deleteOwnedDecisionRegistration({ kind: "personal", ownerId: userId }, "openrouter", id),
    ).toBe(false);
    // A second owner keeps the shared row alive, so only the explicit clear can unset the server's slot.
    await llmProviderRepo.upsertDecisionModelRegistration({ userId, decisionModelId: id });
    await testSql`UPDATE server_model_configs SET decision_model_id = ${id} WHERE server_id = ${serverId}`;
    expect(
      await llmProviderRepo.deleteOwnedDecisionRegistration({ kind: "server", ownerId: serverId }, "openrouter", id),
    ).toBe(true);
    const [slot] = await testSql<Array<{ decision_model_id: number | null }>>`
      SELECT decision_model_id FROM server_model_configs WHERE server_id = ${serverId}
    `;
    expect(slot?.decision_model_id).toBeNull();
    expect(
      await llmProviderRepo.deleteOwnedDecisionRegistration({ kind: "personal", ownerId: userId }, "openrouter", id),
    ).toBe(true);
    expect(await llmModelRepo.loadDecisionModelByProviderAndCodename("openrouter", "fixture-decision")).toBeNull();
    const seeds = personal.filter((model) => !model.is_scoped_registration);
    const catalogDefault = decisionSections
      .flatMap((section) => section.rows)
      .find((row) => row.provider === "openrouter" && row.isDefault);
    if (!catalogDefault) throw new Error("Missing default Decision model in the catalog");
    expect(seeds.find((model) => model.codename === catalogDefault.codename)?.input_token_limit).toBe(
      catalogDefault.inputTokenLimit,
    );
    expect(seeds.every((model) => model.provider === "openrouter")).toBe(true);
  });

  it("offers Google's seeded Decision models only to saved-key owners and executes with each scope's key", async () => {
    const model = await llmModelRepo.loadDecisionModelByProviderAndCodename("google", "gemini-decision-2");
    expect(model).toMatchObject({
      is_default: true,
      is_scoped_registration: false,
      input_token_limit: 262144,
      input_price_per_million: 0.1,
      output_price_per_million: 0,
      supported_primitives: ["predicate", "choice"],
    });
    if (!model) throw new Error("Missing Google Decision seed");
    const scopes = [
      { kind: "server", ownerId: serverId },
      { kind: "personal", ownerId: userId },
    ] as const;
    const calls: Array<{ provider: string; key: string | null; style: string }> = [];
    const transport = spyOn(GoogleProvider.prototype, "callDecisions").mockImplementation(async (request) => {
      calls.push({ provider: request.reference.provider, key: request.apiKey, style: request.apiStyle });
      return callGoogleDecisions(request, async () =>
        Response.json({
          answers: { q: { type: "noul", noul: 0.8, confidence: 0.8 } },
          usage: { total_input_tokens: 10, total_output_tokens: 0, total_tokens: 10 },
        }),
      );
    });
    try {
      for (const scope of scopes) {
        expect((await loadDecisionModelsForScope(scope)).some((entry) => entry.model.provider === "google")).toBe(
          false,
        );
        const key = await encryptApiKey(`fixture-${scope.kind}-google-decision`);
        if (scope.kind === "server") {
          await testSql`INSERT INTO saved_provider_configs (server_id, provider, api_key, key_version)
            VALUES (${serverId}, 'google', ${key.encrypted}, ${key.version})`;
        } else {
          await testSql`INSERT INTO user_saved_provider_configs (user_id, provider, api_key, key_version)
            VALUES (${userId}, 'google', ${key.encrypted}, ${key.version})`;
        }
        const options = await loadDecisionModelsForScope(scope);
        expect(options.map((entry) => entry.model)).toContainEqual(
          expect.objectContaining({ provider: "google", codename: "gemini-decision-1", is_default: false }),
        );
        const selected = options.find((entry) => entry.model.provider === "google" && entry.model.is_default);
        expect(selected?.reference).toEqual({
          provider: "google",
          modelId: model.decision_model_id,
          registrationId: null,
          customEndpointId: null,
        });
        if (!selected) throw new Error("Missing owned Google Decision option");
        expect((await loadProviderModelChoices(scope, "decision", "google")).map((choice) => choice.id)).toContain(
          model.decision_model_id,
        );
        expect(
          await callDecisionsForProvider({
            scope,
            reference: selected.reference,
            evidence: "fixture",
            questions: [{ type: "predicate", id: "q", instructions: "Evaluate the evidence." }],
          }),
        ).toMatchObject({
          status: "completed",
          actualModel: "gemini-decision-2",
          usage: { inputTokens: 10, outputTokens: 0 },
        });
        expect(calls.at(-1)).toEqual({
          provider: "google",
          key: `fixture-${scope.kind}-google-decision`,
          style: "google-decisions",
        });
      }
      expect(await llmProviderRepo.deleteServerProviderRegistration(serverId, "google")).toBe(true);
      expect((await loadDecisionModelsForScope(scopes[0])).some((entry) => entry.model.provider === "google")).toBe(
        false,
      );
      expect((await loadDecisionModelsForScope(scopes[1])).some((entry) => entry.model.provider === "google")).toBe(
        true,
      );
    } finally {
      transport.mockRestore();
      await llmProviderRepo.deleteServerProviderRegistration(serverId, "google");
      await llmProviderRepo.deleteUserProviderRegistration(userId, "google");
    }
  });

  it("registers and edits exact custom identities without activating text, then deletes only the owned registration", async () => {
    const input = {
      scope: { kind: "personal" as const, ownerId: userId, baseConfig: createServerConfig() },
      label: "fixture-system-one",
      capability: "decision" as const,
      apiStyle: "system-one" as const,
      endpointUrl: "https://example.invalid/gateway/v1",
      modelName: "jev-1.13.0",
      numCtx: 32000,
    };
    const saved = await registerCustomEndpoint(input);
    expect(saved).not.toBeNull();
    if (!saved?.modelId) throw new Error("Missing registered model");
    const config = await llmProviderRepo.loadUserSavedProviderConfig(userId, saved.provider);
    expect(config?.llm_id).toBeNull();
    expect(saved.customEndpoint.is_default).toBe(false);
    expect(await llmModelRepo.loadAvailableModelsForProvider(saved.provider)).toEqual(null);
    const edited = await registerCustomEndpoint({
      ...input,
      modelName: "jev-latest",
      editingEndpointId: saved.customEndpoint.custom_endpoint_id,
    });
    expect(edited?.modelId).toBe(saved.modelId);
    expect(edited?.customEndpoint.custom_endpoint_id).toBe(saved.customEndpoint.custom_endpoint_id);
    const options = await llmModelRepo.loadDecisionModelOptions({ kind: "personal", ownerId: userId });
    const selected = options.find(
      (option) => option.reference.customEndpointId === saved.customEndpoint.custom_endpoint_id,
    );
    expect(selected?.model.codename).toBe("jev-latest");
    expect(selected?.reference).toMatchObject({
      provider: saved.provider,
      modelId: saved.modelId,
      registrationId: null,
    });
    if (!selected) throw new Error("Missing owned model option");
    const result = await callDecisionsForProvider({
      scope: { kind: "server", ownerId: serverId },
      reference: selected.reference,
      evidence: "fixture",
      questions: [{ type: "predicate", id: "criterion", instructions: "fixture" }],
    });
    expect(result).toMatchObject({ status: "unavailable", reason: "not-owned", errorLogged: false });
    expect(
      await llmProviderRepo.deleteOwnedDecisionRegistration(
        { kind: "server", ownerId: serverId },
        saved.provider,
        saved.modelId,
      ),
    ).toBe(false);
    expect(
      await llmProviderRepo.deleteOwnedDecisionRegistration(
        { kind: "personal", ownerId: userId },
        saved.provider,
        saved.modelId,
      ),
    ).toBe(true);
    expect(
      (await llmModelRepo.loadDecisionModelOptions({ kind: "personal", ownerId: userId })).some(
        (option) => option.reference.provider === saved.provider,
      ),
    ).toBe(false);
    expect(await llmProviderRepo.loadUserSavedProviderConfig(userId, saved.provider)).not.toBeNull();
    expect(
      await llmProviderRepo.deleteUserCustomEndpointConnectionGroup(userId, [saved.customEndpoint.connection_id]),
    ).toBe(true);
    expect(await llmProviderRepo.loadUserSavedProviderConfig(userId, saved.provider)).toBeNull();
  });

  it("preserves Decision registrations and the server slot during reset and clears them with the owner's provider", async () => {
    const id = await llmModelRepo.upsertDecisionModel({
      provider: "openrouter",
      codename: "fixture-shared-owner",
      inputTokenLimit: 8192,
    });
    await llmProviderRepo.upsertDecisionModelRegistration({ serverId, decisionModelId: id });
    await llmProviderRepo.upsertDecisionModelRegistration({ userId, decisionModelId: id });
    await testSql`INSERT INTO saved_provider_configs (server_id, provider, api_key, key_version) VALUES (${serverId}, 'openrouter', ${Buffer.from("fixture")}, 1) ON CONFLICT (server_id, provider) DO NOTHING`;
    const selectedDecision = async () =>
      (
        await testSql<Array<{ decision_model_id: number | null }>>`
          SELECT decision_model_id FROM server_model_configs WHERE server_id = ${serverId}
        `
      )[0]?.decision_model_id;
    await testSql`UPDATE server_model_configs SET decision_model_id = ${id} WHERE server_id = ${serverId}`;
    await resetRepository.resetServerConfiguration(serverId);
    expect(await selectedDecision()).toBe(id);
    expect(
      (await llmModelRepo.loadDecisionModelOptions({ kind: "server", ownerId: serverId })).some(
        (option) => option.reference.modelId === id,
      ),
    ).toBe(true);
    expect(await llmProviderRepo.deleteDecisionModelRegistration({ serverId, decisionModelId: id })).toBe(true);
    expect(await selectedDecision()).toBeNull();
    await llmProviderRepo.upsertDecisionModelRegistration({ serverId, decisionModelId: id });
    await testSql`UPDATE server_model_configs SET decision_model_id = ${id} WHERE server_id = ${serverId}`;
    expect(await llmProviderRepo.deleteServerProviderRegistration(serverId, "openrouter")).toBe(true);
    expect(await selectedDecision()).toBeNull();
    expect(
      (await llmModelRepo.loadAvailableDecisionModels("openrouter", false, { kind: "server", ownerId: serverId })).some(
        (model) => model.decision_model_id === id,
      ),
    ).toBe(false);
    expect(
      (await llmModelRepo.loadAvailableDecisionModels("openrouter", false, { kind: "personal", ownerId: userId })).some(
        (model) => model.decision_model_id === id,
      ),
    ).toBe(true);
    await llmProviderRepo.deleteDecisionModelRegistration({ userId, decisionModelId: id });
    await llmModelRepo.deleteOrphanedDecisionModel(id);
  });

  it("rejects chat styles and undocumented input limits without persisting decision models", async () => {
    for (const apiStyle of ["openai-compatible", "ollama-native"] as const) {
      expect(
        await registerCustomEndpoint({
          scope: { kind: "personal", ownerId: userId, baseConfig: createServerConfig() },
          label: "fixture-invalid",
          capability: "decision",
          apiStyle,
          endpointUrl: "https://example.invalid/v1",
          modelName: "fixture",
          numCtx: 8192,
        }),
      ).toBeNull();
    }
    expect(
      await llmModelRepo
        .upsertDecisionModel({ provider: "openrouter", codename: "fixture-invalid", inputTokenLimit: Number.NaN })
        .catch(() => null),
    ).toBeNull();
    expect(await llmModelRepo.loadDecisionModelByProviderAndCodename("openrouter", "fixture-invalid")).toBeNull();
  });

  it("admits managed Decisions through option validation without admitting another scope's registrations", async () => {
    const modelId = await llmModelRepo.upsertDecisionModel({
      provider: "openrouter",
      codename: "fixture-managed-decision",
      inputTokenLimit: 8192,
    });
    await llmProviderRepo.upsertDecisionModelRegistration({ serverId, decisionModelId: modelId });
    await testSql`UPDATE decision_models SET supported_primitives = '["predicate", "choice"]'::jsonb WHERE decision_model_id = ${modelId}`;
    let entitled = true;
    const contexts = {
      server: { credentialProvider: "test-decision" },
      personal: { credentialProvider: "test-decision" },
    };
    const reports: ProviderUsageReport[] = [];
    const calls: Array<{ key: string | null; context: unknown }> = [];
    const stopReporting = registerProviderUsageReporter((context, report) => {
      expect(context === contexts.server || context === contexts.personal).toBe(true);
      reports.push(report);
    });
    const transport = spyOn(capabilities, "resolveDecisionsCapability").mockResolvedValue(
      Object.assign(new OpenrouterProvider(), {
        callDecisions: async (request: import("@/types/provider/featureInterfaces").ProviderDecisionRequest) => {
          calls.push({ key: request.apiKey, context: currentProviderUsageContext() });
          return callOpenRouterDecisions(request, async () =>
            Response.json({
              model: "fixture-managed-decision",
              answers: { q: { type: "noul", noul: 0.8 } },
              usage: { input_tokens: 10, cost: 0.001 },
            }),
          );
        },
      }),
    );
    const dispose = registerProviderOption({
      value: "test-decision",
      catalogProvider: "openrouter",
      capabilities: ["decision", "nudge-checker"],
      copy: {
        labelKey: "commands.providers.entry_kind_provider",
        entryDescriptionKeys: {
          server: "commands.providers.entry_kind_provider",
          personal: "commands.providers.entry_kind_provider",
        },
        addActionLabelKey: "commands.providers.select_add_provider",
        addActionDescriptionKeys: {
          server: "commands.providers.select_add_provider_description",
          personal: "commands.providers.select_add_provider_description",
        },
        removeImpactKey: "commands.providers.remove_impact_provider",
      },
      availability: () => ({ eligible: true }),
      selection: {
        load: async () => null,
        ensure: async () => true,
        claim: async () => true,
        remove: async () => "removed",
        owns: (scope, slot) => scope.state !== undefined && slot === "nudge-checker",
        validateModel: async ({ capability, modelCodename }) =>
          entitled && capability === "decision" && modelCodename === "fixture-managed-decision",
        resolveCredentials: async (input) => {
          if ("usageContext" in input) return null;
          if (!entitled)
            throw new ProviderRequestDeniedError(contexts[input.scope.kind], () => ({
              titleKey: "general.errors.api_key_error_title",
              description: "fixture",
            }));
          expect(input.capability).toBe("decision");
          expect(input.modelId).toBe(modelId);
          return { apiKey: `managed-${input.scope.kind}`, usageContext: contexts[input.scope.kind] };
        },
      },
    });
    try {
      const server = { kind: "server", ownerId: serverId } as const;
      const personal = { kind: "personal", ownerId: userId } as const;
      expect((await loadProviderModelChoices(server, "decision", "test-decision")).map((model) => model.id)).toEqual([
        modelId,
      ]);
      expect(await loadProviderModelChoices(personal, "decision", "test-decision")).toEqual([]);
      await llmProviderRepo.upsertDecisionModelRegistration({ userId, decisionModelId: modelId });
      for (const scope of [server, personal]) {
        const request = {
          scope,
          reference: (await loadDecisionModelsForScope(scope, "test-decision"))[0].reference,
          credentials:
            (await findProviderOption("test-decision")?.selection.resolveCredentials?.({
              scope,
              capability: "decision",
              modelId,
            })) ?? undefined,
          evidence: "fixture",
          questions: [{ type: "predicate" as const, id: "q", instructions: "fixture" }],
        };
        expect(
          (await loadDecisionModelsForScope(scope, "test-decision")).map((entry) => entry.model.decision_model_id),
        ).toEqual([modelId]);
        expect((await callDecisionsForProvider(request)).status).toBe("completed");
        expect(calls.at(-1)).toEqual({ key: `managed-${scope.kind}`, context: contexts[scope.kind] });
        entitled = false;
        expect(await loadDecisionModelsForScope(scope, "test-decision")).toEqual([]);
        expect(await loadProviderModelChoices(scope, "decision", "test-decision")).toEqual([]);
        expect((await callDecisionsForProvider(request)).status).toBe("denied");
        entitled = true;
      }
      const state = createPersona({ server_id: serverId });
      const checker = await resolveMatcherBackend(state, {
        llm_id: null,
        checker_llm_id: null,
        checker_decision_model_id: modelId,
      });
      expect(checker.backend).toMatchObject({ kind: "decision", slot: "nudge-checker" });
      if (checker.backend?.kind !== "decision") throw new Error("Missing pinned checker");
      expect(
        (
          await callDecisionsForProvider({
            scope: { ...server, state },
            slot: checker.backend.slot,
            credentials: checker.backend.credentials,
            reference: checker.backend.reference,
            evidence: "fixture",
            questions: [{ type: "predicate", id: "q", instructions: "fixture" }],
          })
        ).status,
      ).toBe("completed");
      expect(calls.at(-1)).toEqual({ key: "managed-server", context: contexts.server });
      expect(calls).toHaveLength(3);
      expect(reports).toHaveLength(3);
      expect(
        reports.every(
          (report) =>
            report.costUsd === 0.001 &&
            report.inputTokens === 10 &&
            report.modelCodename === "fixture-managed-decision",
        ),
      ).toBe(true);
    } finally {
      transport.mockRestore();
      stopReporting();
      dispose();
      await llmProviderRepo.deleteDecisionModelRegistration({ serverId, decisionModelId: modelId });
      await llmProviderRepo.deleteDecisionModelRegistration({ userId, decisionModelId: modelId });
      await llmModelRepo.deleteOrphanedDecisionModel(modelId);
    }
  });

  it("executes through exact server and personal credentials using a local fake transport", async () => {
    const calls: Array<{ authorization: string | null; model: unknown; path: string }> = [];
    const transport = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        const body = (await request.json()) as { model: unknown };
        calls.push({
          authorization: request.headers.get("authorization"),
          model: body.model,
          path: new URL(request.url).pathname,
        });
        return Response.json({ model: "fixture-version", answers: { criterion: { type: "noul", noul: 0.8 } } });
      },
    });
    try {
      for (const scope of [
        { kind: "server" as const, ownerId: serverId, baseConfig: createServerConfig() },
        { kind: "personal" as const, ownerId: userId, baseConfig: createServerConfig() },
      ]) {
        const saved = await registerCustomEndpoint({
          scope,
          label: "fixture-credentials",
          capability: "decision",
          apiStyle: "system-one",
          endpointUrl: `http://localhost:${transport.port}/gateway/v1`,
          modelName: `${scope.kind}-decision`,
          numCtx: 8192,
          authToken: `${scope.kind}-fixture-key`,
        });
        if (!saved?.modelId) throw new Error("Missing credential fixture registration");
        const selected = (await llmModelRepo.loadDecisionModelOptions(scope)).find(
          (option) => option.reference.modelId === saved.modelId,
        );
        if (!selected) throw new Error("Missing credential fixture option");
        const result = await callDecisionsForProvider({
          scope,
          reference: selected.reference,
          evidence: "fixture",
          questions: [{ type: "predicate", id: "criterion", instructions: "fixture" }],
        });
        expect(result.status).toBe("completed");
        expect(calls.at(-1)).toEqual({
          authorization: `Bearer ${scope.kind}-fixture-key`,
          model: `${scope.kind}-decision`,
          path: "/gateway/v1/systemone",
        });
        const deleted =
          scope.kind === "server"
            ? await llmProviderRepo.deleteServerCustomEndpointConnectionGroup(serverId, [
                saved.customEndpoint.connection_id,
              ])
            : await llmProviderRepo.deleteUserCustomEndpointConnectionGroup(userId, [
                saved.customEndpoint.connection_id,
              ]);
        expect(deleted).toBe(true);
      }
    } finally {
      transport.stop(true);
    }
  });
});
