import { emitScheduledWorkNudge } from "@/timers/scheduledWorkSignals";
import { invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCacheStore";
import { sql } from "@/utils/db/client";
import { ownedServersOnly } from "@/utils/db/repositories/shardFilter";
import type { ShardTopology } from "@/utils/discord/shardOwnership";

export interface PersonaSentence {
  persona_id: number;
  channel_disc_id: string;
  jailed_by_disc_id: string | null;
  reason: string;
  jailed_at: Date;
  release_at: Date;
  released_at: Date;
}

interface DueRelease {
  server_id: number;
  server_disc_id: string;
  persona_id: number;
  release_at: Date;
}

export const personaJailRepository = {
  async jail(
    serverDiscId: string,
    personaId: number,
    channelId: string,
    userId: number,
    hours: number,
    reason: string,
  ) {
    const [row] = await sql<{ release_at: Date }[]>`
      INSERT INTO persona_jails (persona_id, channel_disc_id, jailed_by, reason, release_at)
      SELECT p.persona_id, ${channelId}, ${userId}, ${reason}, CURRENT_TIMESTAMP + ${hours} * INTERVAL '1 hour'
      FROM personas p JOIN servers s USING (server_id)
      WHERE p.persona_id = ${personaId} AND s.server_disc_id = ${serverDiscId}
      ON CONFLICT (persona_id) DO UPDATE SET
        channel_disc_id = EXCLUDED.channel_disc_id, jailed_by = EXCLUDED.jailed_by, reason = EXCLUDED.reason,
        jailed_at = EXCLUDED.jailed_at, release_at = EXCLUDED.release_at
      WHERE persona_jails.release_at <= CURRENT_TIMESTAMP
      RETURNING release_at
    `;
    if (row) {
      invalidateTomoriStateCache(serverDiscId);
      emitScheduledWorkNudge("persona_jailed");
      return { created: true, releaseAt: row.release_at };
    }
    const [existing] = await sql<{ release_at: Date }[]>`
      SELECT j.release_at FROM persona_jails j JOIN personas p USING (persona_id) JOIN servers s USING (server_id)
      WHERE j.persona_id = ${personaId} AND s.server_disc_id = ${serverDiscId}
    `;
    if (!existing) throw new Error("The selected persona or sentence changed during the arrest");
    return { created: false, releaseAt: existing.release_at };
  },

  async release(serverDiscId: string, personaId: number, cause: "pardon" | "expired"): Promise<PersonaSentence | null> {
    const [row] = await sql<PersonaSentence[]>`
      DELETE FROM persona_jails j USING personas p, servers s
      WHERE j.persona_id = ${personaId} AND p.persona_id = j.persona_id
        AND p.server_id = s.server_id AND s.server_disc_id = ${serverDiscId}
        AND ${cause === "pardon" ? sql`j.release_at > CURRENT_TIMESTAMP` : sql`j.release_at <= CURRENT_TIMESTAMP`}
      RETURNING j.persona_id, j.channel_disc_id, j.jailed_at, j.release_at, j.reason,
        LEAST(j.release_at, CURRENT_TIMESTAMP) AS released_at,
        (SELECT user_disc_id FROM users WHERE user_id = j.jailed_by) AS jailed_by_disc_id
    `;
    if (row) invalidateTomoriStateCache(serverDiscId);
    return row ?? null;
  },

  async due(topology: ShardTopology): Promise<DueRelease[]> {
    return await sql<DueRelease[]>`
      SELECT p.server_id, s.server_disc_id, j.persona_id, j.release_at
      FROM persona_jails j JOIN personas p USING (persona_id) JOIN servers s USING (server_id)
      WHERE j.release_at <= CURRENT_TIMESTAMP AND ${ownedServersOnly(topology)}
    `;
  },

  async next(topology: ShardTopology, excludedServerIds: readonly number[]): Promise<Date | null> {
    const [row] = await sql<{ release_at: Date }[]>`
      SELECT j.release_at FROM persona_jails j JOIN personas p USING (persona_id) JOIN servers s USING (server_id)
      WHERE ${ownedServersOnly(topology)} AND NOT (p.server_id = ANY(${sql.array([...excludedServerIds], "INT")}))
      ORDER BY j.release_at LIMIT 1
    `;
    return row?.release_at ?? null;
  },
};
