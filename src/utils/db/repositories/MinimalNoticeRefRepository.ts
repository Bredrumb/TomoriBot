import {
  type MinimalNoticeRef,
  resolvedMinimalNoticeRefSchema,
  type ResolvedMinimalNoticeRefRow,
} from "@/types/db/schema";
import { sql } from "@/utils/db/client";
import { log } from "@/utils/misc/logger";

const RETENTION_DAYS = 30;

class MinimalNoticeRefRepository {
  async record(messageDiscId: string, ref: MinimalNoticeRef): Promise<boolean> {
    try {
      await sql`
        INSERT INTO minimal_notice_refs (message_disc_id, ref_kind, ref_id, generation_source, generation_prompt, notice_body)
        VALUES (
          ${messageDiscId}, ${ref.kind},
          ${"id" in ref ? ref.id : null},
          ${ref.kind === "generation" ? ref.source : null}::jsonb,
          ${ref.kind === "generation" ? ref.prompt : ref.kind === "voice" ? ref.spokenText : null},
          ${"body" in ref ? ref.body : null}
        )
        ON CONFLICT (message_disc_id) DO NOTHING
      `;
      return true;
    } catch (error) {
      log.error(`Error recording minimal notice ref for message ${messageDiscId} (${ref.kind}):`, error);
      return false;
    }
  }

  async resolveByMessageIds(messageDiscIds: string[]): Promise<Map<string, ResolvedMinimalNoticeRefRow>> {
    const result = new Map<string, ResolvedMinimalNoticeRefRow>();
    if (messageDiscIds.length === 0) {
      return result;
    }

    try {
      const rows = await sql<ResolvedMinimalNoticeRefRow[]>`
        SELECT
          r.message_disc_id,
          r.ref_kind,
          r.ref_id,
          r.generation_source,
          r.generation_prompt,
          r.notice_body,
          COALESCE(sm.content, pm.content) AS memory_content,
          COALESCE(sm.tags, pm.tags) AS memory_tags,
          rem.reminder_purpose
        FROM minimal_notice_refs r
        LEFT JOIN server_memories sm
          ON r.ref_kind = 'server_memory' AND sm.server_memory_id = r.ref_id
        LEFT JOIN personal_memories pm
          ON r.ref_kind = 'personal_memory' AND pm.personal_memory_id = r.ref_id
        LEFT JOIN reminders rem
          ON r.ref_kind = 'task' AND rem.reminder_id = r.ref_id
        WHERE r.message_disc_id = ANY(${sql.array(messageDiscIds, "TEXT")})
          AND r.created_at > NOW() - make_interval(days => ${RETENTION_DAYS})
      `;

      for (const row of rows) {
        const parsed = resolvedMinimalNoticeRefSchema.safeParse(row);
        if (!parsed.success) {
          log.warn(`Invalid minimal_notice_refs row for message ${row.message_disc_id}: ${parsed.error.message}`);
          continue;
        }
        result.set(parsed.data.message_disc_id, parsed.data);
      }
    } catch (error) {
      log.error(`Error resolving minimal notice refs (${messageDiscIds.length} ids):`, error);
    }
    return result;
  }

  async pruneExpired(): Promise<number> {
    try {
      const rows = await sql<Array<{ message_disc_id: string }>>`
        DELETE FROM minimal_notice_refs
        WHERE created_at <= NOW() - make_interval(days => ${RETENTION_DAYS})
        RETURNING message_disc_id
      `;
      return rows.length;
    } catch (error) {
      log.error("Error pruning expired minimal notice refs", error);
      return 0;
    }
  }
}

export const minimalNoticeRefRepository = new MinimalNoticeRefRepository();
