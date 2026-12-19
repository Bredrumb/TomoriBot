import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { SQL } from "bun";
import { setHostedSpeechSelection, setHostedTranscriptionSelection } from "@/utils/db/repositories/SpeechRepository";
import { resolveSpeechTargets, resolveTranscriptionTargets } from "@/utils/provider/speechEndpointResolver";
import { encryptApiKey } from "@/utils/security/crypto";
import { DB_TESTS_AVAILABLE, executeTestSqlFile, setupTestDb, testSql } from "./setup/testDb";

describe.skipIf(!DB_TESTS_AVAILABLE)("ElevenLabs provider", () => {
  const migration = "src/db/migrations/151_elevenlabs_provider.sql";
  const serverDiscIds = ["_rt_elevenlabs_custom", "_rt_elevenlabs_opt_key", "_rt_elevenlabs_expired"];
  const userDiscIds = ["_rt_elevenlabs_user", "_rt_elevenlabs_expired_user"];
  const servers: Record<string, number> = {};
  const users: Record<string, number> = {};
  let userId = 0;
  const speechModels: Record<string, number> = {};
  const transcriptionModels: Record<string, number> = {};

  async function legacyConnection(
    tx: SQL,
    owner: { serverId: number } | { userId: number },
    capability: "speech" | "transcription",
  ): Promise<{ connectionId: number; endpointId: number }> {
    const serverId = "serverId" in owner ? owner.serverId : null;
    const ownerUserId = "userId" in owner ? owner.userId : null;
    const apiStyle = capability === "speech" ? "elevenlabs" : "elevenlabs-transcription";
    const [connection] = await tx`
      INSERT INTO custom_endpoint_connections (server_id, user_id, label, capability, api_style, endpoint_url, requires_auth)
      VALUES (${serverId}, ${ownerUserId}, 'elevenlabs', ${capability}, ${apiStyle}, 'https://api.elevenlabs.io', true)
      RETURNING connection_id
    `;
    const [endpoint] = await tx`
      INSERT INTO custom_endpoints (connection_id, is_default) VALUES (${connection.connection_id}, true)
      RETURNING custom_endpoint_id
    `;
    return { connectionId: connection.connection_id, endpointId: endpoint.custom_endpoint_id };
  }

  beforeAll(async () => {
    await setupTestDb();
    await testSql`DELETE FROM servers WHERE server_disc_id IN ${testSql(serverDiscIds)}`;
    await testSql`DELETE FROM users WHERE user_disc_id IN ${testSql(userDiscIds)}`;
    for (const discId of serverDiscIds) {
      const [row] = await testSql`INSERT INTO servers (server_disc_id) VALUES (${discId}) RETURNING server_id`;
      await testSql`INSERT INTO server_model_configs (server_id) VALUES (${row.server_id})`;
      servers[discId] = row.server_id;
    }
    for (const discId of userDiscIds) {
      const [row] = await testSql`INSERT INTO users (user_disc_id) VALUES (${discId}) RETURNING user_id`;
      users[discId] = row.user_id;
    }
    userId = users._rt_elevenlabs_user ?? 0;
    for (const row of await testSql`SELECT speech_model_id, codename FROM speech_models WHERE provider = 'elevenlabs'`)
      speechModels[row.codename] = row.speech_model_id;
    for (const row of await testSql`
      SELECT transcription_model_id, codename FROM transcription_models WHERE provider = 'elevenlabs'
    `)
      transcriptionModels[row.codename] = row.transcription_model_id;
  });

  afterAll(async () => {
    await executeTestSqlFile("src/db/migrations/162_zonos_voice_samples.sql");
    await testSql`DELETE FROM servers WHERE server_disc_id IN ${testSql(serverDiscIds)}`;
    await testSql`DELETE FROM users WHERE user_disc_id IN ${testSql(userDiscIds)}`;
  });

  it("moves custom ElevenLabs registrations and leftover keys in place with their bindings", async () => {
    const serverId = servers._rt_elevenlabs_custom ?? 0;
    const optKeyServerId = servers._rt_elevenlabs_opt_key ?? 0;
    const key = await encryptApiKey("synthetic-elevenlabs-key");
    let speechConfigId = 0;
    let speechRevision = 0;
    let personalSpeechConfigId = 0;
    let bindingId = 0;

    // The current triggers reject custom ElevenLabs selections and bindings, so the legacy rows are seeded with them
    // disabled inside one transaction that other sessions cannot observe.
    await testSql.begin(async (tx) => {
      await tx`ALTER TABLE server_speech_configs DISABLE TRIGGER validate_speech_endpoint_selections`;
      await tx`ALTER TABLE speech_voice_bindings DISABLE TRIGGER validate_speech_voice_binding`;

      const speech = await legacyConnection(tx, { serverId }, "speech");
      const transcription = await legacyConnection(tx, { serverId }, "transcription");
      const [speechConfig] = await tx`
        INSERT INTO saved_provider_configs (server_id, provider, api_key, key_version)
        VALUES (${serverId}, ${`custom:${speech.connectionId}`}, ${key.encrypted}, ${key.version})
        RETURNING saved_config_id, credential_revision
      `;
      speechConfigId = speechConfig.saved_config_id;
      speechRevision = speechConfig.credential_revision;
      await tx`
        INSERT INTO saved_provider_configs (server_id, provider, api_key, key_version)
        VALUES (${serverId}, ${`custom:${transcription.connectionId}`}, ${key.encrypted}, ${key.version})
      `;
      await tx`
        INSERT INTO server_speech_configs (server_id, speech_clone_endpoint_id) VALUES (${serverId}, ${speech.endpointId})
      `;
      const [sample] = await tx`
        INSERT INTO voice_samples (server_id, name, file_path) VALUES (${serverId}, 'Juno', 'juno.wav')
        RETURNING sample_id
      `;
      const [binding] = await tx`
        INSERT INTO speech_voice_bindings (saved_config_id, credential_revision, transport, sample_id, prompt_hash, voice_id)
        VALUES (${speechConfigId}, ${speechRevision}, 'elevenlabs', ${sample.sample_id}, '', 'synthetic-clone-id')
        RETURNING speech_voice_binding_id
      `;
      bindingId = binding.speech_voice_binding_id;

      const personalSpeech = await legacyConnection(tx, { userId }, "speech");
      const personalTranscription = await legacyConnection(tx, { userId }, "transcription");
      const [personalConfig] = await tx`
        INSERT INTO user_saved_provider_configs (user_id, provider, api_key, key_version, assigned_capabilities, enabled_capabilities)
        VALUES (${userId}, ${`custom:${personalSpeech.connectionId}`}, ${key.encrypted}, ${key.version},
          ARRAY['speech_clone'], ARRAY['speech_clone'])
        RETURNING user_saved_config_id
      `;
      personalSpeechConfigId = personalConfig.user_saved_config_id;
      await tx`
        INSERT INTO user_saved_provider_configs (user_id, provider, api_key, key_version, assigned_capabilities, enabled_capabilities)
        VALUES (${userId}, ${`custom:${personalTranscription.connectionId}`}, ${key.encrypted}, ${key.version},
          ARRAY['transcription'], '{}')
      `;

      await tx`
        INSERT INTO opt_api_keys (server_id, service_name, api_key, key_version)
        VALUES (${optKeyServerId}, 'elevenlabs', ${key.encrypted}, ${key.version})
      `;

      await tx`ALTER TABLE speech_voice_bindings ENABLE TRIGGER validate_speech_voice_binding`;
      await tx`ALTER TABLE server_speech_configs ENABLE TRIGGER validate_speech_endpoint_selections`;
    });

    await executeTestSqlFile(migration);
    await executeTestSqlFile(migration);

    expect(
      await testSql<
        { saved_config_id: number; credential_revision: number }[]
      >`SELECT saved_config_id, credential_revision FROM saved_provider_configs WHERE server_id = ${serverId}`,
    ).toEqual([{ saved_config_id: speechConfigId, credential_revision: speechRevision }]);
    const [serverSpeech] = await testSql<Record<string, number | null>[]>`
      SELECT speech_clone_model_id, speech_clone_endpoint_id, transcription_model_id
      FROM server_speech_configs WHERE server_id = ${serverId}
    `;
    expect(serverSpeech).toEqual({
      speech_clone_model_id: speechModels.eleven_v4,
      speech_clone_endpoint_id: null,
      transcription_model_id: transcriptionModels.scribe_v3,
    });
    expect(
      await testSql<
        { pending_delete: boolean }[]
      >`SELECT pending_delete FROM speech_voice_bindings WHERE speech_voice_binding_id = ${bindingId}`,
    ).toEqual([{ pending_delete: false }]);
    expect(
      await testSql<{ count: number }[]>`
        SELECT count(*)::int AS count FROM custom_endpoint_connections
        WHERE server_id = ${serverId} OR user_id = ${userId}
      `,
    ).toEqual([{ count: 0 }]);

    const [personal] = await testSql<Record<string, unknown>[]>`
      SELECT user_saved_config_id, provider, speech_clone_model_id, transcription_model_id,
        assigned_capabilities, enabled_capabilities
      FROM user_saved_provider_configs WHERE user_id = ${userId}
    `;
    expect(personal).toEqual({
      user_saved_config_id: personalSpeechConfigId,
      provider: "elevenlabs",
      speech_clone_model_id: speechModels.eleven_v4,
      transcription_model_id: transcriptionModels.scribe_v3,
      assigned_capabilities: ["speech_clone", "transcription"],
      enabled_capabilities: ["speech_clone"],
    });

    expect(
      await testSql<
        { provider: string }[]
      >`SELECT provider FROM saved_provider_configs WHERE server_id = ${optKeyServerId}`,
    ).toEqual([{ provider: "elevenlabs" }]);
    expect(
      await testSql<
        { count: number }[]
      >`SELECT count(*)::int AS count FROM opt_api_keys WHERE server_id = ${optKeyServerId}`,
    ).toEqual([{ count: 0 }]);
  });

  it("keeps the live key when only the speech registration expired", async () => {
    const serverId = servers._rt_elevenlabs_expired ?? 0;
    const expiredUserId = users._rt_elevenlabs_expired_user ?? 0;
    const key = await encryptApiKey("synthetic-elevenlabs-key");
    let liveConfigId = 0;
    let livePersonalConfigId = 0;
    await testSql.begin(async (tx) => {
      const speech = await legacyConnection(tx, { serverId }, "speech");
      const transcription = await legacyConnection(tx, { serverId }, "transcription");
      await tx`
        INSERT INTO saved_provider_configs (server_id, provider, api_key, key_version)
        VALUES (${serverId}, ${`custom:${speech.connectionId}`}, NULL, ${key.version})
      `;
      const [live] = await tx`
        INSERT INTO saved_provider_configs (server_id, provider, api_key, key_version)
        VALUES (${serverId}, ${`custom:${transcription.connectionId}`}, ${key.encrypted}, ${key.version})
        RETURNING saved_config_id
      `;
      liveConfigId = live.saved_config_id;

      const personalSpeech = await legacyConnection(tx, { userId: expiredUserId }, "speech");
      const personalTranscription = await legacyConnection(tx, { userId: expiredUserId }, "transcription");
      await tx`
        INSERT INTO user_saved_provider_configs (user_id, provider, api_key, key_version)
        VALUES (${expiredUserId}, ${`custom:${personalSpeech.connectionId}`}, NULL, ${key.version})
      `;
      const [personalLive] = await tx`
        INSERT INTO user_saved_provider_configs (user_id, provider, api_key, key_version, assigned_capabilities, enabled_capabilities)
        VALUES (${expiredUserId}, ${`custom:${personalTranscription.connectionId}`}, ${key.encrypted}, ${key.version},
          ARRAY['transcription'], ARRAY['transcription'])
        RETURNING user_saved_config_id
      `;
      livePersonalConfigId = personalLive.user_saved_config_id;
    });

    await executeTestSqlFile(migration);

    expect(
      await testSql<{ saved_config_id: number; has_key: boolean }[]>`
        SELECT saved_config_id, api_key IS NOT NULL AS has_key FROM saved_provider_configs WHERE server_id = ${serverId}
      `,
    ).toEqual([{ saved_config_id: liveConfigId, has_key: true }]);
    expect(
      await testSql<{ transcription_model_id: number | null }[]>`
        SELECT transcription_model_id FROM server_speech_configs WHERE server_id = ${serverId}
      `,
    ).toEqual([{ transcription_model_id: transcriptionModels.scribe_v3 ?? null }]);
    expect(
      await testSql<Record<string, unknown>[]>`
        SELECT user_saved_config_id, api_key IS NOT NULL AS has_key, transcription_model_id, enabled_capabilities
        FROM user_saved_provider_configs WHERE user_id = ${expiredUserId}
      `,
    ).toEqual([
      {
        user_saved_config_id: livePersonalConfigId,
        has_key: true,
        transcription_model_id: transcriptionModels.scribe_v3,
        enabled_capabilities: expect.arrayContaining(["transcription"]),
      },
    ]);
  });

  it("speaks and transcribes with the selected ElevenLabs models until the key is removed", async () => {
    const serverId = servers._rt_elevenlabs_custom ?? 0;
    const scope = { kind: "server" as const, ownerId: serverId };

    for (const codename of ["eleven_v4_turbo", "eleven_multilingual_v2", "eleven_v4"]) {
      expect(await setHostedSpeechSelection(scope, speechModels[codename] ?? 0, "clone")).toBe(true);
      const { clone } = await resolveSpeechTargets(serverId);
      expect(clone?.kind === "hosted-model" ? clone.model.codename : null).toBe(codename);
    }
    for (const codename of ["scribe_v2", "scribe_v3"]) {
      expect(await setHostedTranscriptionSelection(scope, transcriptionModels[codename] ?? 0)).toBe(true);
      const [target] = await resolveTranscriptionTargets(serverId, null);
      expect(target?.kind === "hosted-model" ? target.model.codename : null).toBe(codename);
    }

    await testSql`DELETE FROM saved_provider_configs WHERE server_id = ${serverId} AND provider = 'elevenlabs'`;
    expect(
      await testSql<Record<string, number | null>[]>`
        SELECT speech_clone_model_id, transcription_model_id FROM server_speech_configs WHERE server_id = ${serverId}
      `,
    ).toEqual([{ speech_clone_model_id: null, transcription_model_id: null }]);
    expect(
      await testSql<{ count: number }[]>`
        SELECT count(*)::int AS count FROM speech_voice_bindings b
        JOIN voice_samples s USING (sample_id) WHERE s.server_id = ${serverId}
      `,
    ).toEqual([{ count: 0 }]);
  });
});
