import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { applyProviderCopy, previewProviderCopy } from "@/utils/db/repositories/ProviderCopyRepository";
import {
  assignProviderOwner,
  verifyProviderOwnership,
  verifiableProviderIds,
} from "@/utils/db/repositories/ProviderOwnershipRepository";
import { imageModelRepo } from "@/utils/db/repositories/ImageModelRepository";
import {
  loadCredentialActivityReferences,
  recordCredentialRequestAttempt,
  clearInactiveApiKeys,
} from "@/utils/db/repositories/ApiKeyRetentionRepository";
import { CUSTOM_ENDPOINT_PLACEHOLDER_KEY } from "@/utils/provider/legacyCustomProvider";
import { registerCustomEndpoint } from "@/utils/provider/customEndpointService";
import { createServerConfig } from "../../helpers/fixtures";
import { llmProviderRepo } from "@/utils/db/repositories/LlmProviderRepository";
import { keyManager } from "@/utils/security/keyManager";
import { addRotationKey } from "@/utils/security/keyRotation";
import { storeOptApiKey } from "@/utils/security/crypto";
import * as remote from "@/utils/security/remoteUrlSecurity";
import { useFullEnvSandbox } from "../../helpers/env";
import { cleanupFixtures, insertFixtures, FIXTURE_IDS, type FixtureRefs } from "./setup/fixtures";
import { DB_TESTS_AVAILABLE, setupTestDb, testSql as db } from "./setup/testDb";

const source = "_rt_copy_source";
const target = FIXTURE_IDS.serverDiscId;
const user = FIXTURE_IDS.userDiscId;
const other = FIXTURE_IDS.altUserDiscId;
const secret = "synthetic_copy_test_secret_version_one";
const key = "synthetic_provider_credential";

describe.skipIf(!DB_TESTS_AVAILABLE)("server provider copy", () => {
  useFullEnvSandbox();
  let fixture: FixtureRefs;
  let server: number;
  let alt: number;
  beforeAll(async () => {
    await setupTestDb();
    fixture = await insertFixtures(db);
    const [actor] =
      await db`INSERT INTO users(user_disc_id) VALUES(${other}) ON CONFLICT (user_disc_id) DO UPDATE SET user_disc_id=EXCLUDED.user_disc_id RETURNING user_id`;
    alt = actor.user_id;
  });
  beforeEach(async () => {
    process.env.CRYPTO_SECRET_V1 = secret;
    process.env.CRYPTO_SECRET_CURRENT = "1";
    keyManager.initialize();
    await db`DELETE FROM servers WHERE server_disc_id=${source}`;
    await db`DELETE FROM custom_endpoint_connections WHERE server_id=${fixture.serverId}`;
    await db`DELETE FROM saved_provider_configs WHERE server_id=${fixture.serverId}`;
    await db`DELETE FROM api_key_rotation WHERE server_id=${fixture.serverId}`;
    await db`DELETE FROM opt_api_keys WHERE server_id=${fixture.serverId}`;
    const [row] = await db`INSERT INTO servers(server_disc_id) VALUES(${source}) RETURNING server_id`;
    server = row.server_id;
    await db`INSERT INTO personas(server_id,persona_nickname) VALUES(${server},'Mika')`;
    await db`INSERT INTO saved_provider_configs(server_id,provider,api_key,llm_temperature) VALUES(${server},'openrouter',pgp_sym_encrypt(${key},${secret}),0.75)`;
  });
  afterAll(async () => {
    await db`DELETE FROM servers WHERE server_disc_id=${source}`;
    await cleanupFixtures(db);
    await db`DELETE FROM image_diffusion_models WHERE codename = '_rt_copy_image'`;
    await db`DELETE FROM llms WHERE llm_codename IN ('_rt_owned_text','_rt_copy_seed','_rt_copy_registered')`;
  });

  it("requires matching proof and keeps credentials independent after a one-way merge", async () => {
    expect((await previewProviderCopy(source, target, user))?.[0].reason).toBe("unverified");
    expect(await verifyProviderOwnership(source, user, "provider:openrouter", "different")).toBe(false);
    expect(await verifyProviderOwnership(source, user, "provider:openrouter", key)).toBe(true);
    expect(await verifyProviderOwnership(source, other, "provider:openrouter", key)).toBe(false);
    expect(await addRotationKey(server, "openrouter", "synthetic_key_one", user)).toBe(true);
    expect(await addRotationKey(server, "openrouter", "synthetic_key_two", other)).toBe(true);
    expect(await storeOptApiKey(server, "brave-search", "synthetic_search_key", user)).toBe(true);
    await db`INSERT INTO llms(llm_provider,llm_codename,is_scoped_registration) VALUES('openrouter','_rt_copy_seed',false),('openrouter','_rt_copy_registered',true)`;
    await db`INSERT INTO scoped_model_registrations(server_id,llm_id) SELECT ${server},llm_id FROM llms WHERE llm_codename IN ('_rt_copy_seed','_rt_copy_registered')`;
    const [image] =
      await db`INSERT INTO image_diffusion_models(provider,codename,is_scoped_registration) VALUES('openrouter','_rt_copy_image',true) RETURNING diffusion_model_id`;
    const [registration] =
      await db`INSERT INTO scoped_model_registrations(server_id,diffusion_model_id) VALUES(${server},${image.diffusion_model_id}) RETURNING scoped_model_registration_id`;
    await db`INSERT INTO image_model_preferences(saved_config_id,diffusion_model_id,scoped_model_registration_id,purpose,enabled,is_default)
      SELECT saved_config_id,${image.diffusion_model_id},${registration.scoped_model_registration_id},'Portraits',true,true FROM saved_provider_configs WHERE server_id=${server}`;
    const biases = [{ id: "positive", text: "garden", value: 1, kind: "text", tokenizations: [] }];
    await db`UPDATE saved_provider_configs SET llm_logit_biases=${biases} WHERE server_id=${server}`;
    const [active] = await db`SELECT llm_id,api_key FROM server_model_configs WHERE server_id=${fixture.serverId}`;
    const preview = (await previewProviderCopy(source, target, user)) ?? [];
    expect(preview).toHaveLength(2);
    expect(preview[0]).toMatchObject({ reason: null, backups: 1, otherBackups: 1, models: 2 });
    expect(JSON.stringify(preview)).not.toContain(key);
    expect(await applyProviderCopy(source, target, other, preview)).toBe(false);
    await imageModelRepo.setPurpose(
      { kind: "server", ownerId: server },
      { provider: "openrouter", modelId: image.diffusion_model_id },
      "Landscapes",
    );
    expect(await applyProviderCopy(source, target, user, preview)).toBe(false);
    const refreshed = (await previewProviderCopy(source, target, user)) ?? [];
    expect(await applyProviderCopy(source, target, user, refreshed)).toBe(true);
    expect(await applyProviderCopy(source, target, user, preview)).toBe(false);
    const [result] =
      await db`SELECT dest.api_key<>src.api_key AS independent,pgp_sym_decrypt(dest.api_key,${secret}) AS plaintext,dest.llm_temperature,dest.credential_owner_user_id,
        jsonb_typeof(dest.llm_logit_biases) AS bias_type,dest.llm_logit_biases
      FROM saved_provider_configs dest JOIN saved_provider_configs src USING(provider)
      WHERE dest.server_id=${fixture.serverId} AND src.server_id=${server}`;
    expect(result).toMatchObject({
      independent: true,
      bias_type: "array",
      llm_logit_biases: biases,
      plaintext: key,
      llm_temperature: 0.75,
      credential_owner_user_id: fixture.userId,
    });
    expect(
      await db<
        { llm_id: number | null; api_key: Buffer | null }[]
      >`SELECT llm_id,api_key FROM server_model_configs WHERE server_id=${fixture.serverId}`,
    ).toEqual([active]);
    expect(await db`SELECT * FROM scoped_model_registrations WHERE server_id=${fixture.serverId}`).toHaveLength(2);
    const [preference] =
      await db`SELECT p.* FROM image_model_preferences p JOIN scoped_model_registrations r USING(scoped_model_registration_id)
      WHERE r.server_id=${fixture.serverId}`;
    expect(preference).toMatchObject({ purpose: "Landscapes", enabled: false, is_default: false });
    expect(
      await db`SELECT * FROM opt_api_keys WHERE server_id=${fixture.serverId} AND credential_owner_user_id=${fixture.userId}`,
    ).toHaveLength(1);
    expect(
      await db<
        { credential_owner_user_id: number | null }[]
      >`SELECT credential_owner_user_id FROM api_key_rotation WHERE server_id=${fixture.serverId} AND NOT is_main_key_pointer`,
    ).toEqual([{ credential_owner_user_id: fixture.userId }]);
  });
  it("verifies backup keys separately and requires ownership of the primary to copy them", async () => {
    expect(await addRotationKey(server, "openrouter", "synthetic_backup_one")).toBe(true);
    expect(await addRotationKey(server, "openrouter", "synthetic_backup_two")).toBe(true);
    expect(await verifyProviderOwnership(source, user, "provider:openrouter", "synthetic_backup_one")).toBe(true);
    expect((await previewProviderCopy(source, target, user))?.[0]).toMatchObject({
      reason: "unverified",
      backups: 1,
      unverifiedBackups: 1,
    });
    expect(await verifyProviderOwnership(source, other, "provider:openrouter", key)).toBe(true);
    const selection = (await previewProviderCopy(source, target, user)) ?? [];
    expect(selection[0].reason).toBe("other");
    expect(await applyProviderCopy(source, target, user, selection)).toBe(false);
    expect((await previewProviderCopy(source, target, other))?.[0]).toMatchObject({
      reason: null,
      backups: 0,
      otherBackups: 1,
      unverifiedBackups: 1,
    });
  });

  it("skips unreadable backups when verifying and copying a provider", async () => {
    expect(await addRotationKey(server, "openrouter", "synthetic_backup", user)).toBe(true);
    await db`UPDATE api_key_rotation SET is_enabled=false WHERE server_id=${server} AND NOT is_main_key_pointer`;
    const missingVersion = Math.max(...keyManager.getAvailableVersions()) + 1;
    await db`INSERT INTO api_key_rotation(server_id,provider,api_key,key_version,credential_owner_user_id,is_enabled)
      VALUES (${server},'openrouter',pgp_sym_encrypt('first','retired_secret'),${missingVersion},NULL,false),
             (${server},'openrouter',pgp_sym_encrypt('second','retired_secret'),1,NULL,false),
             (${server},'openrouter',pgp_sym_encrypt('third','retired_secret'),1,${fixture.userId},true)`;
    expect(await verifyProviderOwnership(source, user, "provider:openrouter", key)).toBe(true);
    expect((await verifiableProviderIds(source, user)).has("provider:openrouter")).toBe(false);
    const preview = (await previewProviderCopy(source, target, user)) ?? [];
    expect(preview[0]).toMatchObject({
      reason: null,
      backups: 1,
      otherBackups: 0,
      unverifiedBackups: 0,
      unavailableBackups: 3,
    });
    expect(await applyProviderCopy(source, target, user, preview)).toBe(true);
    expect(
      await db<
        { token: string; is_enabled: boolean }[]
      >`SELECT pgp_sym_decrypt(api_key,${secret}) AS token,is_enabled FROM api_key_rotation
      WHERE server_id=${fixture.serverId} AND NOT is_main_key_pointer`,
    ).toEqual([{ token: "synthetic_backup", is_enabled: false }]);
  });

  it("previews host assignment and rejects a stale selection atomically", async () => {
    await db`INSERT INTO saved_provider_configs(server_id,provider,api_key,credential_owner_user_id)
      VALUES(${server},'google',pgp_sym_encrypt(${key},${secret}),${alt}),(${server},'vertex',pgp_sym_encrypt(${key},${secret}),NULL)`;
    expect(await assignProviderOwner(source, user, { apply: false, all: false })).toMatchObject({
      providers: 1,
      reassigned: 0,
    });
    expect((await previewProviderCopy(source, target, user))?.map((p) => p.reason)).toEqual(["unverified", "other"]);
    await assignProviderOwner(source, user, { apply: true, all: false });
    expect((await previewProviderCopy(source, target, user))?.map((p) => p.reason)).toEqual([null, "other"]);
    expect(await assignProviderOwner(source, user, { apply: true, all: true })).toMatchObject({
      providers: 1,
      reassigned: 1,
    });
    const selection = (await previewProviderCopy(source, target, user)) ?? [];
    await db`UPDATE saved_provider_configs SET api_key=pgp_sym_encrypt('replacement',${secret}) WHERE server_id=${server} AND provider='google'`;
    expect(await applyProviderCopy(source, target, user, selection)).toBe(false);
    expect(await db`SELECT * FROM saved_provider_configs WHERE server_id=${fixture.serverId}`).toHaveLength(0);
    expect(await previewProviderCopy(source, source, user)).toBeNull();
  });
  it("keeps a manager's model changes from transferring ownership and assigns a replacement key to its submitter", async () => {
    expect(await verifyProviderOwnership(source, user, "provider:openrouter", key)).toBe(true);
    const config = await llmProviderRepo.loadSavedProviderConfig(server, "openrouter");
    if (!config) throw new Error("Missing saved config");
    const selection = (await previewProviderCopy(source, target, user)) ?? [];
    expect(
      await llmProviderRepo.upsertSavedProviderConfig(
        server,
        { ...config, llm_temperature: 1 },
        { actorDiscId: other },
      ),
    ).toBe(true);
    expect((await previewProviderCopy(source, target, user))?.[0].reason).toBeNull();
    expect(await applyProviderCopy(source, target, user, selection)).toBe(false);
    const [replacement] = await db`SELECT pgp_sym_encrypt('replacement',${secret}) AS value`;
    expect(
      await llmProviderRepo.upsertSavedProviderConfig(
        server,
        { ...config, api_key: replacement.value },
        { actorDiscId: other },
      ),
    ).toBe(true);
    expect((await previewProviderCopy(source, target, user))?.[0].reason).toBe("other");
  });
  it("assigns and copies tokenless endpoints with retired placeholders alongside healthy providers", async () => {
    const connections = await db<
      { connection_id: number }[]
    >`INSERT INTO custom_endpoint_connections(server_id,label,capability,api_style,endpoint_url,requires_auth)
      VALUES (${server},'garden','text','openai-compatible','https://models.example.com',false),(${server},'garden','embedding','openai-compatible','https://models.example.com',false)
      RETURNING connection_id`;
    const missingVersion = Math.max(...keyManager.getAvailableVersions()) + 1;
    await db`INSERT INTO saved_provider_configs(server_id,provider,api_key,key_version)
      SELECT server_id,'custom:'||connection_id,
        CASE WHEN capability='text' THEN pgp_sym_encrypt(${CUSTOM_ENDPOINT_PLACEHOLDER_KEY},'retired_secret') END,
        ${missingVersion} FROM custom_endpoint_connections WHERE server_id=${server}`;
    await db`INSERT INTO opt_api_keys(server_id,service_name,api_key) VALUES(${server},'novelai',pgp_sym_encrypt(${key},${secret})),(${fixture.serverId},'novelai',pgp_sym_encrypt(${key},${secret}))`;
    await db`INSERT INTO saved_provider_configs(server_id,provider,api_key) VALUES(${server},'novelai',pgp_sym_encrypt(${key},${secret}))`;
    expect((await previewProviderCopy(source, target, user))?.find((item) => item.kind === "endpoint")?.reason).toBe(
      "host",
    );
    expect(await verifyProviderOwnership(source, user, `endpoint:${connections[0].connection_id}`, key)).toBe(false);
    expect(await assignProviderOwner(source, user, { apply: true, all: false })).toMatchObject({
      providers: 2,
      endpoints: 1,
      optional: 1,
    });
    const preview = (await previewProviderCopy(source, target, user)) ?? [];
    expect(preview.find((item) => item.kind === "endpoint")).toMatchObject({ reason: null, requiresAuth: false });
    expect(preview.find((item) => item.name === "novelai")?.reason).toBe("existing");
    const [dest] = await db`SELECT credential_owner_user_id FROM opt_api_keys WHERE server_id=${fixture.serverId}`;
    expect(dest.credential_owner_user_id).toBeNull();
    const selected = preview.filter((item) => !item.reason);
    const validate = spyOn(remote, "validateRemoteUrl").mockResolvedValue({ valid: true });
    try {
      expect(await applyProviderCopy(source, target, user, selected)).toBe(true);
    } finally {
      validate.mockRestore();
    }
    expect(await llmProviderRepo.loadSavedProviderConfig(fixture.serverId, "openrouter")).not.toBeNull();
    expect(
      await db<
        { capability: string; token: string | null; key_version: number }[]
      >`SELECT c.capability,pgp_sym_decrypt(s.api_key,${secret}) AS token,s.key_version
      FROM custom_endpoint_connections c JOIN saved_provider_configs s ON s.provider='custom:'||c.connection_id
      WHERE c.server_id=${fixture.serverId} ORDER BY c.capability`,
    ).toEqual([
      { capability: "embedding", token: null, key_version: 1 },
      { capability: "text", token: CUSTOM_ENDPOINT_PLACEHOLDER_KEY, key_version: 1 },
    ]);
  });
  it("keeps an expired endpoint missing when a model is registered and rejects legacy placeholders as proof", async () => {
    const [connection] =
      await db`INSERT INTO custom_endpoint_connections(server_id,label,capability,api_style,endpoint_url,requires_auth)
      VALUES(${server},'maple','decision','system-one','https://models.example.com/v1',true) RETURNING connection_id`;
    const provider = `custom:${connection.connection_id}`;
    const entry = `endpoint:${connection.connection_id}`;
    await db`INSERT INTO saved_provider_configs(server_id,provider) VALUES(${server},${provider})`;
    const model = await registerCustomEndpoint({
      scope: { kind: "server", ownerId: server, baseConfig: createServerConfig() },
      label: "maple",
      capability: "decision",
      apiStyle: "system-one",
      endpointUrl: "https://models.example.com/v1",
      modelName: "maple-v1",
      numCtx: 8192,
    });
    try {
      expect(model?.provider).toBe(provider);
      expect((await llmProviderRepo.loadSavedProviderConfig(server, provider))?.api_key).toBeNull();
      await db`UPDATE saved_provider_configs SET api_key=pgp_sym_encrypt(${CUSTOM_ENDPOINT_PLACEHOLDER_KEY},${secret})
        WHERE server_id=${server} AND provider=${provider}`;
      expect(await verifyProviderOwnership(source, user, entry, CUSTOM_ENDPOINT_PLACEHOLDER_KEY)).toBe(false);
      expect((await previewProviderCopy(source, target, user))?.find((c) => c.id === entry)?.reason).toBe("missing");
      expect(await assignProviderOwner(source, user, { apply: true, all: true })).toMatchObject({ endpoints: 0 });
    } finally {
      await db`DELETE FROM decision_models WHERE provider=${provider}`;
    }
  });

  it.each([
    "a missing key version",
    "an unreadable token",
  ])("isolates providers, Brave and endpoints with %s", async (failure) => {
    const [broken, healthy] = await db<{ connection_id: number }[]>`
      INSERT INTO custom_endpoint_connections(server_id,label,capability,api_style,endpoint_url,requires_auth)
      VALUES (${server},'willow','text','openai-compatible','https://models.example.com/v1',true),
             (${server},'alder','text','openai-compatible','https://models.example.net/v1',true)
      RETURNING connection_id`;
    const brokenId = `endpoint:${broken.connection_id}`;
    const healthyId = `endpoint:${healthy.connection_id}`;
    const version = failure === "a missing key version" ? Math.max(...keyManager.getAvailableVersions()) + 1 : 1;
    await db`INSERT INTO saved_provider_configs(server_id,provider,api_key,key_version)
      VALUES (${server},${`custom:${broken.connection_id}`},pgp_sym_encrypt(${key},'retired_secret'),${version}),
             (${server},${`custom:${healthy.connection_id}`},pgp_sym_encrypt(${key},${secret}),1),
             (${server},'google',pgp_sym_encrypt(${key},'retired_secret'),${version})`;
    await db`INSERT INTO opt_api_keys(server_id,service_name,api_key,key_version)
      VALUES (${server},'brave-search',pgp_sym_encrypt(${key},'retired_secret'),${version})`;

    const verifiable = await verifiableProviderIds(source, user);
    expect(verifiable.has(healthyId)).toBe(true);
    expect(await verifyProviderOwnership(source, user, "provider:openrouter", key)).toBe(true);
    const preview = (await previewProviderCopy(source, target, user)) ?? [];
    for (const id of [brokenId, "provider:google", "brave"]) {
      expect(verifiable.has(id)).toBe(false);
      expect(await verifyProviderOwnership(source, user, id, key)).toBe(false);
      expect(preview.find((item) => item.id === id)?.reason).toBe("missing");
    }
    expect(preview.find((item) => item.id === healthyId)?.reason).toBe("unverified");
    const selected = preview.filter((item) => item.id === "provider:openrouter");
    expect(await applyProviderCopy(source, target, user, selected)).toBe(true);
    expect(await llmProviderRepo.loadSavedProviderConfig(fixture.serverId, "openrouter")).not.toBeNull();
  });

  it("lets the manager who restored one capability verify the remaining legacy token", async () => {
    const connections = await db<
      { connection_id: number }[]
    >`INSERT INTO custom_endpoint_connections(server_id,label,capability,api_style,endpoint_url,requires_auth)
      VALUES (${server},'alder','text','openai-compatible','https://models.example.com/v1',true),
        (${server},'alder','embedding','openai-compatible','https://models.example.com/v1',true)
      RETURNING connection_id`;
    const entry = `endpoint:${connections[0].connection_id}`;
    await db`INSERT INTO saved_provider_configs(server_id,provider,api_key)
      SELECT server_id,'custom:'||connection_id,CASE WHEN capability='text' THEN pgp_sym_encrypt(${key},${secret}) END
      FROM custom_endpoint_connections WHERE server_id=${server}`;
    expect((await verifiableProviderIds(source, user)).has(entry)).toBe(false);
    const [newKey] = await db`SELECT pgp_sym_encrypt(${key},${secret}) AS encrypted`;
    expect(
      await llmProviderRepo.updateServerCustomEndpointConnectionGroup({
        serverId: server,
        actorDiscId: user,
        connectionIds: connections.map((c) => c.connection_id),
        encryptedApiKey: newKey.encrypted,
        keyVersion: 1,
      }),
    ).toBe(true);
    expect((await verifiableProviderIds(source, other)).has(entry)).toBe(false);
    expect((await verifiableProviderIds(source, user)).has(entry)).toBe(true);
    expect(await verifyProviderOwnership(source, user, entry, key)).toBe(true);
    expect((await verifiableProviderIds(source, user)).has(entry)).toBe(false);
    expect((await previewProviderCopy(source, target, user))?.find((c) => c.id === entry)?.reason).toBeNull();
  });

  it("keeps activity shared within a copied endpoint and separate from the source", async () => {
    await db`INSERT INTO custom_endpoint_connections(server_id,label,capability,api_style,endpoint_url,requires_auth)
      SELECT ${server},'orchard',capability,'openai-compatible','https://models.example.com/v1',true
      FROM unnest(ARRAY['text','embedding','image']) capability`;
    await db`WITH token AS MATERIALIZED (SELECT pgp_sym_encrypt(${key},${secret}) AS ciphertext)
      INSERT INTO saved_provider_configs(server_id,provider,api_key,credential_owner_user_id)
      SELECT server_id,'custom:'||connection_id,ciphertext,${fixture.userId} FROM custom_endpoint_connections CROSS JOIN token
      WHERE server_id=${server}`;
    const selection = (await previewProviderCopy(source, target, user))?.filter((c) => c.kind === "endpoint") ?? [];
    expect(selection).toHaveLength(1);
    const validate = spyOn(remote, "validateRemoteUrl").mockResolvedValue({ valid: true });
    try {
      expect(await applyProviderCopy(source, target, user, selection)).toBe(true);
    } finally {
      validate.mockRestore();
    }
    const [copy] = await db`SELECT s.api_key FROM saved_provider_configs s JOIN custom_endpoint_connections c
      ON s.provider='custom:'||c.connection_id WHERE c.server_id=${fixture.serverId} AND c.capability='text'`;
    await db`UPDATE saved_provider_configs SET credential_created_at=NOW()-INTERVAL '91 days'
      WHERE server_id IN (${server},${fixture.serverId}) AND provider LIKE 'custom:%'`;
    await recordCredentialRequestAttempt(await loadCredentialActivityReferences(copy.api_key, db), db);
    await clearInactiveApiKeys(90, db);
    const active = await db<
      { server_id: number }[]
    >`SELECT server_id FROM saved_provider_configs WHERE server_id IN (${server},${fixture.serverId})
      AND provider LIKE 'custom:%' AND api_key IS NOT NULL`;
    expect(active.map((row) => row.server_id)).toEqual([fixture.serverId, fixture.serverId, fixture.serverId]);
  });

  it("copies a custom connection with fresh model IDs and rejects a disallowed URL before writing", async () => {
    const [connection] =
      await db`INSERT INTO custom_endpoint_connections(server_id,label,capability,api_style,endpoint_url,requires_auth)
      VALUES(${server},'willow','text','openai-compatible','https://models.example.com',true) RETURNING connection_id`;
    const provider = `custom:${connection.connection_id}`;
    const [model] =
      await db`INSERT INTO llms(llm_provider,llm_codename,has_tools) VALUES(${provider},'_rt_owned_text',true) RETURNING llm_id`;
    await db`INSERT INTO custom_endpoints(connection_id,model_name,model_ref_id,has_tools)
      VALUES(${connection.connection_id},'_rt_owned_text',${model.llm_id},true)`;
    await db`INSERT INTO saved_provider_configs(server_id,provider,api_key,llm_id) VALUES(${server},${provider},pgp_sym_encrypt(${key},${secret}),${model.llm_id})`;
    expect(
      await llmProviderRepo.upsertCustomEndpointConnection({
        serverId: server,
        label: "willow",
        capability: "text",
        apiStyle: "openai-compatible",
        endpointUrl: "https://changed.example.com",
        requiresAuth: false,
      }),
    ).toBeNull();
    expect(
      await llmProviderRepo.updateServerCustomEndpointConnectionGroup({
        serverId: server,
        connectionIds: [connection.connection_id],
        endpointUrl: "https://changed.example.com",
      }),
    ).toBe(false);
    expect(await verifyProviderOwnership(source, user, `endpoint:${connection.connection_id}`, key)).toBe(true);
    const selected =
      (await previewProviderCopy(source, target, user))?.filter((item) => item.kind === "endpoint") ?? [];
    expect(selected[0]).toMatchObject({ models: 1, requiresAuth: true, reason: null });
    const validate = spyOn(remote, "validateRemoteUrl").mockResolvedValue({ valid: false });
    try {
      await expect(applyProviderCopy(source, target, user, selected)).rejects.toThrow("Invalid endpoint");
      expect(await db`SELECT * FROM custom_endpoint_connections WHERE server_id=${fixture.serverId}`).toHaveLength(0);
      validate.mockResolvedValue({ valid: true });
      expect(await applyProviderCopy(source, target, user, selected)).toBe(true);
      const [copy] =
        await db`SELECT c.connection_id,m.model_ref_id,l.llm_id,l.has_tools FROM custom_endpoint_connections c
        JOIN custom_endpoints m USING(connection_id) JOIN saved_provider_configs s ON s.provider='custom:'||c.connection_id
        JOIN llms l ON l.llm_id=s.llm_id AND s.provider=l.llm_provider
        WHERE c.server_id=${fixture.serverId} AND c.label='willow'`;
      expect(copy.connection_id).not.toBe(connection.connection_id);
      expect(copy.llm_id).not.toBe(model.llm_id);
      expect(copy.model_ref_id).toBe(copy.llm_id);
      expect(copy.has_tools).toBe(true);
    } finally {
      validate.mockRestore();
    }
  });
});
