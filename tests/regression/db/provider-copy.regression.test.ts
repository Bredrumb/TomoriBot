import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { applyProviderCopy, previewProviderCopy } from "@/utils/db/repositories/ProviderCopyRepository";
import { assignProviderOwner, verifyProviderOwnership } from "@/utils/db/repositories/ProviderOwnershipRepository";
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
    const [active] = await db`SELECT llm_id,api_key FROM server_model_configs WHERE server_id=${fixture.serverId}`;
    const preview = (await previewProviderCopy(source, target, user)) ?? [];
    expect(preview).toHaveLength(2);
    expect(preview[0]).toMatchObject({ reason: null, backups: 1, otherBackups: 1, models: 2 });
    expect(JSON.stringify(preview)).not.toContain(key);
    expect(await applyProviderCopy(source, target, other, preview)).toBe(false);
    expect(await applyProviderCopy(source, target, user, preview)).toBe(true);
    expect(await applyProviderCopy(source, target, user, preview)).toBe(false);
    const [result] =
      await db`SELECT dest.api_key<>src.api_key AS independent,pgp_sym_decrypt(dest.api_key,${secret}) AS plaintext,dest.llm_temperature,dest.credential_owner_user_id
      FROM saved_provider_configs dest JOIN saved_provider_configs src USING(provider)
      WHERE dest.server_id=${fixture.serverId} AND src.server_id=${server}`;
    expect(result).toMatchObject({
      independent: true,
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
    expect(preference).toMatchObject({ purpose: "Portraits", enabled: false, is_default: false });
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
  it("groups tokenless endpoints for host assignment and leaves legacy destination keys alone", async () => {
    const connections = await db<
      { connection_id: number }[]
    >`INSERT INTO custom_endpoint_connections(server_id,label,capability,api_style,endpoint_url,requires_auth)
      VALUES (${server},'garden','text','openai-compatible','https://models.example.com',false),(${server},'garden','embedding','openai-compatible','https://models.example.com',false)
      RETURNING connection_id`;
    await db`INSERT INTO saved_provider_configs(server_id,provider) SELECT server_id,'custom:'||connection_id FROM custom_endpoint_connections WHERE server_id=${server}`;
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
