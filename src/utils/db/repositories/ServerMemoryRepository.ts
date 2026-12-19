import { voiceLorebookRows } from "@/utils/cache/voiceContextRows";
import { memoryDecayRepository, type MemorySaveResult } from "@/utils/db/repositories/MemoryDecayRepository";
import { MEMORY_DORMANT_DAYS, isMemoryDecayEnabled } from "@/utils/memory/memoryDecay";
import { isRagAvailable } from "@/utils/db/ragAvailability";
import { documentHeadingText, type DocumentHeadingPath } from "@/utils/documents/documentChunker";
import { buildDocumentLexicalText } from "@/utils/documents/lexicalText";
import { lorebookRepository } from "@/modules/lorebooks/db/repositories";
import type { ErrorContext, ServerMemoryRow } from "@/types/db/schema";
import { serverMemorySchema } from "@/types/db/schema";
import { invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCacheStore";
import { sql } from "@/utils/db/client";
import { type MemoryValidationResult, getMemoryLimits, validateMemoryContent } from "@/utils/misc/memoryLimits";
import { log } from "@/utils/misc/logger";
import type { IRepository } from "./IRepository";

type ServerMemoryConfigsRow = {
  memory_tagging_enabled: boolean;
};

type ServerMemoryExportShape = {
  server_disc_id: string;
  memory_configs: ServerMemoryConfigsRow | null;
  memories: Array<{ content: string; tags: string[] }>;
};

type LegacyChannelScopeSource = "documents" | "server_memories" | "persona_lorebook_entries";

export type PendingLegacyChannelScope = {
  source_table: LegacyChannelScopeSource;
  row_id: number;
  server_id: number;
  server_disc_id: string;
  channel_tags: string[];
};

type DocumentListDbRow = {
  document_id: number;
  document_name: string;
  first_chunk: string | null;
  channel_disc_ids: string[];
  channel_scope_pending: boolean;
};

type DocumentMeta = { document_name: string; channel_disc_ids: string[]; channel_scope_pending: boolean };

// Pending legacy #name scopes keep a document out of every channel so unresolved rows match the old unmatched-name
// filter rather than showing everywhere.
function documentScopePending() {
  return sql`EXISTS (
    SELECT 1 FROM legacy_channel_scope_tags l
    WHERE l.source_table = 'documents' AND l.row_id = d.document_id AND l.resolved_at IS NULL
  )`;
}

class ServerMemoryRepository implements IRepository<ServerMemoryExportShape> {
  async countDocuments(serverId: number): Promise<number> {
    try {
      const [row] = await sql<[{ doc_count: string | number }]>`
        SELECT COUNT(*) as doc_count FROM documents WHERE server_id = ${serverId}
      `;
      return Number(row?.doc_count || 0);
    } catch (error) {
      log.error(`Error counting documents for server ${serverId}:`, error);
      return 0;
    }
  }

  async countMismatchedEmbeddingDocuments(serverId: number, embeddingFamily: string): Promise<number> {
    try {
      const [row] = await sql<[{ doc_count: string | number }]>`
        SELECT COUNT(DISTINCT document_id) AS doc_count
        FROM document_chunks
        WHERE server_id = ${serverId}
          AND embedding_family <> ${embeddingFamily}
      `;
      return Number(row?.doc_count || 0);
    } catch (error) {
      log.error(`Error counting mismatched embedding documents for server ${serverId}:`, error);
      return 0;
    }
  }

  async loadServerMemoriesScoped(
    serverId: number,
    personaLineageId: number,
    userId?: number,
  ): Promise<ServerMemoryRow[]> {
    try {
      if (userId !== undefined) {
        return await sql<ServerMemoryRow[]>`
          SELECT server_memory_id, server_id, persona_id, persona_lineage_id, user_id, content, tags, channel_disc_ids,
                 EXISTS (
                   SELECT 1 FROM legacy_channel_scope_tags l
                   WHERE l.source_table = 'server_memories'
                     AND l.row_id = server_memories.server_memory_id
                     AND l.resolved_at IS NULL
                 ) AS channel_scope_pending, decay_days, decay_counted_on, reinforced_on, manually_written, created_at, updated_at
          FROM server_memories
          WHERE server_id = ${serverId}
            AND persona_lineage_id = ${personaLineageId}
            AND user_id = ${userId}
          ORDER BY created_at DESC, server_memory_id DESC
        `;
      }
      return await sql<ServerMemoryRow[]>`
        SELECT server_memory_id, server_id, persona_id, persona_lineage_id, user_id, content, tags, channel_disc_ids,
               EXISTS (
                   SELECT 1 FROM legacy_channel_scope_tags l
                   WHERE l.source_table = 'server_memories'
                     AND l.row_id = server_memories.server_memory_id
                     AND l.resolved_at IS NULL
                 ) AS channel_scope_pending, decay_days, decay_counted_on, reinforced_on, manually_written, created_at, updated_at
        FROM server_memories
        WHERE server_id = ${serverId}
          AND persona_lineage_id = ${personaLineageId}
        ORDER BY created_at DESC, server_memory_id DESC
      `;
    } catch (error) {
      log.error(`Error loading server memories for server ${serverId} lineage ${personaLineageId}:`, error);
      return [];
    }
  }

  // Zero-memory lineages are omitted (matching PersonalMemoryRepository), and userId mirrors loadServerMemoriesScoped
  // so non-manager selector counts stay exact.
  async memoryCountsByLineage(serverId: number, userId?: number): Promise<Map<number, number>> {
    try {
      const rows =
        userId !== undefined
          ? await sql<Array<{ persona_lineage_id: number | string; count: number | string }>>`
              SELECT persona_lineage_id, COUNT(*) AS count
              FROM server_memories
              WHERE server_id = ${serverId}
                AND user_id = ${userId}
              GROUP BY persona_lineage_id
            `
          : await sql<Array<{ persona_lineage_id: number | string; count: number | string }>>`
              SELECT persona_lineage_id, COUNT(*) AS count
              FROM server_memories
              WHERE server_id = ${serverId}
              GROUP BY persona_lineage_id
            `;
      return new Map(rows.map((row) => [Number(row.persona_lineage_id), Number(row.count)]));
    } catch (error) {
      log.error(`Error counting server memories by lineage for server ${serverId}:`, error);
      return new Map();
    }
  }

  // Intentionally omits a source_type filter, matching loadDocuments, so history-sourced documents count alongside
  // uploaded ones in the UI list.
  async documentCountsByPersona(serverId: number): Promise<{ byPersona: Map<number, number>; serverwide: number }> {
    try {
      const rows = await sql<Array<{ persona_id: number | string | null; count: number | string }>>`
        SELECT persona_id, COUNT(*) AS count
        FROM documents
        WHERE server_id = ${serverId}
        GROUP BY persona_id
      `;
      const byPersona = new Map<number, number>();
      let serverwide = 0;
      for (const row of rows) {
        if (row.persona_id === null) {
          serverwide = Number(row.count);
          continue;
        }
        byPersona.set(Number(row.persona_id), Number(row.count));
      }
      return { byPersona, serverwide };
    } catch (error) {
      log.error(`Error counting documents by persona for server ${serverId}:`, error);
      return { byPersona: new Map(), serverwide: 0 };
    }
  }

  async loadServerMemoryContents(serverId: number, personaLineageId: number): Promise<string[]> {
    try {
      const rows = await sql<Array<{ content: string }>>`
        SELECT content
        FROM server_memories
        WHERE server_id = ${serverId}
          AND persona_lineage_id = ${personaLineageId}
      `;
      return rows.map((r) => r.content);
    } catch (error) {
      log.error(`Error loading server memory contents for server ${serverId}:`, error);
      return [];
    }
  }

  // Channel filtering is intentionally left to the caller because it holds the target import channel set.
  async loadServerMemoryContentTags(
    serverId: number,
    personaLineageId: number,
  ): Promise<
    Array<{ content: string; tags: string[] | null; channel_disc_ids: string[]; channel_scope_pending: boolean }>
  > {
    try {
      return await sql<
        Array<{ content: string; tags: string[] | null; channel_disc_ids: string[]; channel_scope_pending: boolean }>
      >`
        SELECT content, tags, channel_disc_ids, EXISTS (
                   SELECT 1 FROM legacy_channel_scope_tags l
                   WHERE l.source_table = 'server_memories'
                     AND l.row_id = server_memories.server_memory_id
                     AND l.resolved_at IS NULL
                 ) AS channel_scope_pending
        FROM server_memories
        WHERE server_id = ${serverId}
          AND persona_lineage_id = ${personaLineageId}
        ORDER BY created_at DESC
      `;
    } catch (error) {
      log.error(`Error loading server memory content/tags for server ${serverId}:`, error);
      return [];
    }
  }

  async documentExistsByName(serverId: number, personaId: number | null, documentName: string): Promise<boolean> {
    try {
      const rows =
        personaId === null
          ? await sql`
              SELECT document_id FROM documents
              WHERE server_id = ${serverId}
                AND persona_id IS NULL
                AND document_name = ${documentName}
              LIMIT 1
            `
          : await sql`
              SELECT document_id FROM documents
              WHERE server_id = ${serverId}
                AND persona_id = ${personaId}
                AND document_name = ${documentName}
              LIMIT 1
            `;
      return rows.length > 0;
    } catch (error) {
      log.error(`Error checking document existence for server ${serverId}:`, error);
      return false;
    }
  }

  async countDocumentsScoped(serverId: number, personaId: number | null): Promise<number> {
    try {
      const [row] =
        personaId === null
          ? await sql<[{ doc_count: string | number }]>`
              SELECT COUNT(*) as doc_count
              FROM documents
              WHERE server_id = ${serverId}
                AND persona_id IS NULL
            `
          : await sql<[{ doc_count: string | number }]>`
              SELECT COUNT(*) as doc_count
              FROM documents
              WHERE server_id = ${serverId}
                AND persona_id = ${personaId}
            `;
      return Number(row?.doc_count || 0);
    } catch (error) {
      log.error(`Error counting documents for server ${serverId}:`, error);
      return 0;
    }
  }

  async countChunksScoped(serverId: number, personaId: number | null): Promise<number> {
    try {
      const [row] =
        personaId === null
          ? await sql<[{ chunk_count: string | number }]>`
              SELECT COUNT(*) as chunk_count
              FROM document_chunks dc
              JOIN documents d ON d.document_id = dc.document_id
              WHERE d.server_id = ${serverId}
                AND d.persona_id IS NULL
            `
          : await sql<[{ chunk_count: string | number }]>`
              SELECT COUNT(*) as chunk_count
              FROM document_chunks dc
              JOIN documents d ON d.document_id = dc.document_id
              WHERE d.server_id = ${serverId}
                AND d.persona_id = ${personaId}
            `;
      return Number(row?.chunk_count || 0);
    } catch (error) {
      log.error(`Error counting chunks for server ${serverId}:`, error);
      return 0;
    }
  }

  // Non-null personaId also checks serverwide documents (persona_id IS NULL) because RAG retrieval includes shared
  // serverwide docs.
  async hasDocumentInScope(serverId: number, personaId: number | null): Promise<boolean> {
    const rows =
      personaId === null
        ? await sql`
            SELECT document_id FROM documents
            WHERE server_id = ${serverId}
              AND persona_id IS NULL
            LIMIT 1
          `
        : await sql`
            SELECT document_id FROM documents
            WHERE server_id = ${serverId}
              AND (persona_id = ${personaId} OR persona_id IS NULL)
            LIMIT 1
          `;
    return rows.length > 0;
  }

  async edit(
    serverMemoryId: number,
    content: string,
    channelDiscIds: string[],
    options?: { manuallyWritten: true },
  ): Promise<boolean> {
    try {
      return await sql.transaction(async (tx) => {
        const [previous] =
          await tx`SELECT content FROM server_memories WHERE server_memory_id = ${serverMemoryId} FOR UPDATE`;
        if (!previous) return false;
        const [updated] = await tx`
          UPDATE server_memories
          SET content = ${content},
              channel_disc_ids = ${sql.array(channelDiscIds, "TEXT")},
              manually_written = manually_written OR ${options?.manuallyWritten ?? false},
              updated_at = NOW()
          WHERE server_memory_id = ${serverMemoryId}
          RETURNING server_memory_id
        `;
        if (!updated) return false;
        await memoryDecayRepository.deleteVectorsForEdit(
          tx,
          { kind: "server", id: serverMemoryId },
          previous.content,
          content,
        );
        await tx`
          UPDATE legacy_channel_scope_tags SET resolved_at = NOW()
          WHERE source_table = 'server_memories' AND row_id = ${serverMemoryId} AND resolved_at IS NULL
        `;
        return true;
      });
    } catch (error) {
      log.error(`Error editing server memory ${serverMemoryId}:`, error);
      return false;
    }
  }

  async remove(serverMemoryId: number): Promise<boolean> {
    try {
      const [deleted] = await sql`
        DELETE FROM server_memories
        WHERE server_memory_id = ${serverMemoryId}
        RETURNING server_memory_id
      `;
      return !!deleted;
    } catch (error) {
      log.error(`Error removing server memory ${serverMemoryId}:`, error);
      return false;
    }
  }

  // Callers must invalidate the Tomori state cache after this transaction commits, because addBatch omits cache
  // invalidation.
  async addBatch(
    serverId: number,
    personaId: number,
    personaLineageId: number,
    taughtByUserId: number,
    memories: string[],
    channelDiscIds: string[] = [],
    options?: { manuallyWritten: true },
  ): Promise<boolean> {
    if (memories.length === 0) return true;

    try {
      await sql.transaction(async (tx) => {
        for (const memory of memories) {
          await tx`
            INSERT INTO server_memories (server_id, persona_id, persona_lineage_id, user_id, content, channel_disc_ids, manually_written)
            VALUES (
              ${serverId}, ${personaId}, ${personaLineageId}, ${taughtByUserId}, ${memory},
              ${sql.array(channelDiscIds, "TEXT")}, ${options?.manuallyWritten ?? false}
            )
          `;
        }
      });
      return true;
    } catch (error) {
      const context: ErrorContext = {
        serverId,
        personaId,
        userId: taughtByUserId,
        errorType: "DatabaseInsertError",
        metadata: {
          operation: "addBatchServerMemories",
          personaLineageId,
          insertCount: memories.length,
        },
      };
      await log.error(
        `Error batch-inserting server memories for server ${serverId} tomori ${personaId}`,
        error,
        context,
      );
      return false;
    }
  }

  // Empty channelDiscIds means every channel, and serverDiscId must be passed so the Tomori state cache invalidates
  // after insert.
  async add(
    serverId: number,
    personaId: number,
    personaLineageId: number,
    taughtByUserId: number,
    content: string,
    serverDiscId?: string,
    channelDiscIds: string[] = [],
    options?: { manuallyWritten: true },
  ): Promise<ServerMemoryRow | null> {
    log.info(
      `Attempting to learn a server memory for server ID ${serverId}, tomori ID ${personaId}, lineage ${personaLineageId} (triggered by user ID ${taughtByUserId}): "${content.substring(0, 50)}..."`,
    );

    const contentValidation = validateMemoryContent(content);
    if (!contentValidation.isValid) {
      log.warn(`Server memory content validation failed for server ID ${serverId}: ${contentValidation.error}`);
      return null;
    }

    const serverLimitCheck = await this.checkServerMemoryLimit(serverId, personaLineageId);
    if (!serverLimitCheck.isValid) {
      log.warn(
        `Server memory limit exceeded for server ID ${serverId}: ${serverLimitCheck.currentCount}/${serverLimitCheck.maxAllowed}`,
      );
      return null;
    }

    const row = await this.addServerMemoryRow(
      serverId,
      personaId,
      personaLineageId,
      taughtByUserId,
      content,
      channelDiscIds,
      options?.manuallyWritten ?? false,
    );
    if (row && serverDiscId) invalidateTomoriStateCache(serverDiscId);
    return row;
  }

  async checkServerMemoryLimit(serverId: number, personaLineageId?: number): Promise<MemoryValidationResult> {
    const limits = getMemoryLimits();

    try {
      const [countResult] =
        personaLineageId !== undefined
          ? await sql`
              SELECT COUNT(*) as memory_count
              FROM server_memories
              WHERE server_id = ${serverId}
                AND persona_lineage_id = ${personaLineageId}
            `
          : await sql`
              SELECT COUNT(*) as memory_count
              FROM server_memories
              WHERE server_id = ${serverId}
            `;

      const currentCount = Number(countResult?.memory_count || 0);

      if (currentCount >= limits.maxServerMemories) {
        return {
          isValid: false,
          error: "SERVER_MEMORY_LIMIT_EXCEEDED",
          currentCount,
          maxAllowed: limits.maxServerMemories,
        };
      }

      return { isValid: true, currentCount, maxAllowed: limits.maxServerMemories };
    } catch (error) {
      log.error(`Error checking server memory limit for server ${serverId}:`, error);
      return { isValid: false, error: "SERVER_MEMORY_LIMIT_EXCEEDED" };
    }
  }

  // ExportRepository owns server_memories row exports, so this method intentionally covers only server_memory_configs
  // and returns memories: [].
  async toExportShape(ownerId: string | number): Promise<ServerMemoryExportShape | null> {
    const serverDiscId = String(ownerId);
    const serverId = await this.resolveServerId(serverDiscId);
    if (!serverId) return null;

    const memoryConfigs = await this.sqlLoadMemoryConfigs(serverId);
    return { server_disc_id: serverDiscId, memory_configs: memoryConfigs, memories: [] };
  }

  async fromExportShape(ownerId: string | number, data: ServerMemoryExportShape): Promise<boolean> {
    const serverDiscId = String(ownerId);
    const serverId = await this.resolveServerId(serverDiscId);
    if (!serverId) {
      log.error(`ServerMemoryRepository.fromExportShape: server ${serverDiscId} not found`);
      return false;
    }

    if (!data.memory_configs) return true;

    try {
      await this.sqlUpsertMemoryConfigs(serverId, data.memory_configs);
      invalidateTomoriStateCache(serverDiscId);
      return true;
    } catch (error) {
      log.error(`ServerMemoryRepository.fromExportShape: write failed for ${serverDiscId}:`, error);
      return false;
    }
  }

  private async resolveServerId(serverDiscId: string): Promise<number | null> {
    const [row] = await sql`
      SELECT server_id FROM servers WHERE server_disc_id = ${serverDiscId} LIMIT 1
    `;
    return (row?.server_id as number | undefined) ?? null;
  }

  private async sqlLoadMemoryConfigs(serverId: number): Promise<ServerMemoryConfigsRow | null> {
    try {
      const [row] = await sql`
        SELECT memory_tagging_enabled FROM server_memory_configs WHERE server_id = ${serverId}
      `;
      return row ? (row as unknown as ServerMemoryConfigsRow) : null;
    } catch (error) {
      log.error(`Error loading server_memory_configs for server ${serverId}:`, error);
      return null;
    }
  }

  private async sqlUpsertMemoryConfigs(serverId: number, row: ServerMemoryConfigsRow): Promise<void> {
    await sql`
      INSERT INTO server_memory_configs (server_id, memory_tagging_enabled)
      VALUES (${serverId}, ${row.memory_tagging_enabled})
      ON CONFLICT (server_id) DO UPDATE SET
        memory_tagging_enabled = EXCLUDED.memory_tagging_enabled,
        updated_at             = NOW()
    `;
  }

  async loadDocuments(serverId: number, personaId: number | null): Promise<DocumentListDbRow[]> {
    if (personaId === null) {
      return await sql<DocumentListDbRow[]>`
        SELECT d.document_id, d.document_name, dc.content AS first_chunk, d.channel_disc_ids,
               ${documentScopePending()} AS channel_scope_pending
        FROM documents d
        LEFT JOIN document_chunks dc
          ON dc.document_id = d.document_id
          AND dc.chunk_index = 0
        WHERE d.server_id = ${serverId}
          AND d.persona_id IS NULL
        ORDER BY d.created_at DESC
      `;
    }
    return await sql<DocumentListDbRow[]>`
      SELECT d.document_id, d.document_name, dc.content AS first_chunk, d.channel_disc_ids,
             ${documentScopePending()} AS channel_scope_pending
      FROM documents d
      LEFT JOIN document_chunks dc
        ON dc.document_id = d.document_id
        AND dc.chunk_index = 0
      WHERE d.server_id = ${serverId}
        AND d.persona_id = ${personaId}
      ORDER BY d.created_at DESC
    `;
  }

  async loadDocumentChunks(
    documentId: number,
    serverId: number,
    personaId: number | null,
  ): Promise<
    Array<{ document_chunk_id: number; chunk_index: number; content: string; heading_path: DocumentHeadingPath | null }>
  > {
    return personaId === null
      ? await sql<
          Array<{
            document_chunk_id: number;
            chunk_index: number;
            content: string;
            heading_path: DocumentHeadingPath | null;
          }>
        >`
          SELECT dc.document_chunk_id, dc.chunk_index, dc.content, dc.heading_path
          FROM document_chunks dc
          JOIN documents d ON d.document_id = dc.document_id
          WHERE dc.document_id = ${documentId}
            AND dc.server_id = ${serverId}
            AND d.persona_id IS NULL
          ORDER BY dc.chunk_index ASC
        `
      : await sql<
          Array<{
            document_chunk_id: number;
            chunk_index: number;
            content: string;
            heading_path: DocumentHeadingPath | null;
          }>
        >`
          SELECT dc.document_chunk_id, dc.chunk_index, dc.content, dc.heading_path
          FROM document_chunks dc
          JOIN documents d ON d.document_id = dc.document_id
          WHERE dc.document_id = ${documentId}
            AND dc.server_id = ${serverId}
            AND d.persona_id = ${personaId}
          ORDER BY dc.chunk_index ASC
        `;
  }

  async updateChunk(params: {
    chunkId: number;
    serverId: number;
    personaId: number | null;
    content: string;
    embeddingVector: string;
    embeddingModelId: number;
    embeddingFamily: string;
  }): Promise<boolean> {
    const { chunkId, serverId, personaId, content, embeddingVector, embeddingModelId, embeddingFamily } = params;
    try {
      const [document] = await sql<Array<{ document_name: string; heading_path: DocumentHeadingPath | null }>>`
        SELECT d.document_name, dc.heading_path
        FROM document_chunks dc JOIN documents d ON d.document_id = dc.document_id
        WHERE dc.document_chunk_id = ${chunkId} AND dc.server_id = ${serverId}
          AND d.persona_id IS NOT DISTINCT FROM ${personaId}::integer
      `;
      if (!document) return false;
      const lexicalText = buildDocumentLexicalText(
        document.document_name,
        content,
        documentHeadingText(document.heading_path),
      );
      const [updated] =
        personaId === null
          ? await sql`
              UPDATE document_chunks
              SET content = ${content},
                  lex_text = ${lexicalText},
                  embedding = ${embeddingVector}::vector,
                  embedding_model_id = ${embeddingModelId},
                  embedding_family = ${embeddingFamily}
              FROM documents
              WHERE document_chunks.document_chunk_id = ${chunkId}
                AND document_chunks.server_id = ${serverId}
                AND document_chunks.document_id = documents.document_id
                AND documents.persona_id IS NULL
              RETURNING document_chunks.document_chunk_id
            `
          : await sql`
              UPDATE document_chunks
              SET content = ${content},
                  lex_text = ${lexicalText},
                  embedding = ${embeddingVector}::vector,
                  embedding_model_id = ${embeddingModelId},
                  embedding_family = ${embeddingFamily}
              FROM documents
              WHERE document_chunks.document_chunk_id = ${chunkId}
                AND document_chunks.server_id = ${serverId}
                AND document_chunks.document_id = documents.document_id
                AND documents.persona_id = ${personaId}
              RETURNING document_chunks.document_chunk_id
            `;
      return !!updated;
    } catch (error) {
      log.error(`Error updating chunk ${chunkId}:`, error);
      return false;
    }
  }

  // Intentionally skips reindexing chunk_index and updating documents.text_content, so callers must rebuild
  // text_content separately if needed.
  async deleteChunk(chunkId: number, serverId: number, personaId: number | null): Promise<boolean> {
    try {
      const [deleted] =
        personaId === null
          ? await sql`
              DELETE FROM document_chunks
              USING documents
              WHERE document_chunks.document_chunk_id = ${chunkId}
                AND document_chunks.server_id = ${serverId}
                AND document_chunks.document_id = documents.document_id
                AND documents.persona_id IS NULL
              RETURNING document_chunks.document_chunk_id
            `
          : await sql`
              DELETE FROM document_chunks
              USING documents
              WHERE document_chunks.document_chunk_id = ${chunkId}
                AND document_chunks.server_id = ${serverId}
                AND document_chunks.document_id = documents.document_id
                AND documents.persona_id = ${personaId}
              RETURNING document_chunks.document_chunk_id
            `;
      return !!deleted;
    } catch (error) {
      log.error(`Error deleting chunk ${chunkId}:`, error);
      return false;
    }
  }

  async loadDocumentMeta(documentId: number, serverId: number, personaId: number | null): Promise<DocumentMeta | null> {
    const [row] =
      personaId === null
        ? await sql<DocumentMeta[]>`
            SELECT d.document_name, d.channel_disc_ids, ${documentScopePending()} AS channel_scope_pending
            FROM documents d
            WHERE d.document_id = ${documentId}
              AND d.server_id = ${serverId}
              AND d.persona_id IS NULL
            LIMIT 1
          `
        : await sql<DocumentMeta[]>`
            SELECT d.document_name, d.channel_disc_ids, ${documentScopePending()} AS channel_scope_pending
            FROM documents d
            WHERE d.document_id = ${documentId}
              AND d.server_id = ${serverId}
              AND d.persona_id = ${personaId}
            LIMIT 1
          `;
    return row ?? null;
  }

  // Empty channelDiscIds means all channels, and saving settles pending legacy scope because the form save is the
  // admin's channel choice.
  async updateDocumentChannelScope(
    documentId: number,
    serverId: number,
    channelDiscIds: string[],
    personaId: number | null,
  ): Promise<boolean> {
    try {
      return await sql.transaction(async (tx) => {
        const [updated] =
          personaId === null
            ? await tx`
                UPDATE documents
                SET channel_disc_ids = ${sql.array(channelDiscIds, "TEXT")}
                WHERE document_id = ${documentId}
                  AND server_id = ${serverId}
                  AND persona_id IS NULL
                RETURNING document_id
              `
            : await tx`
                UPDATE documents
                SET channel_disc_ids = ${sql.array(channelDiscIds, "TEXT")}
                WHERE document_id = ${documentId}
                  AND server_id = ${serverId}
                  AND persona_id = ${personaId}
                RETURNING document_id
              `;
        if (!updated) return false;
        await tx`
          UPDATE legacy_channel_scope_tags SET resolved_at = NOW()
          WHERE source_table = 'documents' AND row_id = ${documentId} AND resolved_at IS NULL
        `;
        return true;
      });
    } catch (error) {
      log.error(`Error updating channel scope for document ${documentId}:`, error);
      return false;
    }
  }

  async loadPendingLegacyChannelScopes(serverDiscId?: string): Promise<PendingLegacyChannelScope[]> {
    const serverFilter = serverDiscId === undefined ? sql`` : sql`AND s.server_disc_id = ${serverDiscId}`;
    return await sql<PendingLegacyChannelScope[]>`
      SELECT l.source_table, l.row_id, l.server_id, s.server_disc_id, l.channel_tags
      FROM legacy_channel_scope_tags l
      JOIN servers s ON s.server_id = l.server_id
      WHERE l.resolved_at IS NULL
        ${serverFilter}
      ORDER BY l.server_id, l.source_table, l.row_id
    `;
  }

  async pruneOrphanedLegacyChannelScopes(): Promise<void> {
    await lorebookRepository.pruneLegacyChannelScopes();
    await sql`
      DELETE FROM legacy_channel_scope_tags l
      WHERE l.source_table = 'server_memories'
        AND NOT EXISTS (SELECT 1 FROM server_memories sm WHERE sm.server_memory_id = l.row_id)
    `;
    const [documentsTable] = await sql<Array<{ name: string | null }>>`
      SELECT to_regclass('public.documents')::text AS name
    `;
    if (!documentsTable?.name) return;
    await sql`
      DELETE FROM legacy_channel_scope_tags l
      WHERE l.source_table = 'documents'
        AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.document_id = l.row_id)
    `;
  }

  // Legacy rows are claimed where resolved_at IS NULL first so rows already resolved by another instance are left
  // untouched.
  async applyLegacyChannelScopes(
    serverId: number,
    resolutions: ReadonlyArray<{ sourceTable: LegacyChannelScopeSource; rowId: number; channelDiscIds: string[] }>,
  ): Promise<void> {
    const lorebookUpdated = await sql.transaction(async (tx) => {
      let updated = false;
      for (const { sourceTable, rowId, channelDiscIds } of resolutions) {
        const [claimed] = await tx`
          UPDATE legacy_channel_scope_tags SET resolved_at = NOW()
          WHERE source_table = ${sourceTable} AND row_id = ${rowId} AND resolved_at IS NULL
          RETURNING row_id
        `;
        if (!claimed) continue;
        if (sourceTable === "documents") {
          await tx`
            UPDATE documents SET channel_disc_ids = ${sql.array(channelDiscIds, "TEXT")}
            WHERE document_id = ${rowId} AND server_id = ${serverId}
          `;
        } else if (sourceTable === "persona_lorebook_entries") {
          updated = true;
          await lorebookRepository.resolveLegacyChannelScope(tx, serverId, rowId, channelDiscIds);
        } else {
          await tx`
            UPDATE server_memories SET channel_disc_ids = ${sql.array(channelDiscIds, "TEXT")}
            WHERE server_memory_id = ${rowId} AND server_id = ${serverId}
          `;
        }
      }
      return updated;
    });
    if (lorebookUpdated) voiceLorebookRows.invalidate(serverId);
  }

  async removeDocument(documentId: number, serverId: number, personaId: number | null): Promise<string | null> {
    const rows =
      personaId === null
        ? await sql`
            DELETE FROM documents
            WHERE document_id = ${documentId}
              AND server_id = ${serverId}
              AND persona_id IS NULL
            RETURNING document_name
          `
        : await sql`
            DELETE FROM documents
            WHERE document_id = ${documentId}
              AND server_id = ${serverId}
              AND persona_id = ${personaId}
            RETURNING document_name
          `;
    return (rows[0]?.document_name as string | undefined) ?? null;
  }

  async loadHistoryDocuments(
    serverId: number,
    personaId: number | null,
  ): Promise<Array<{ document_id: number; document_name: string }>> {
    if (personaId === null) {
      return await sql<Array<{ document_id: number; document_name: string }>>`
        SELECT document_id, document_name
        FROM documents
        WHERE server_id = ${serverId}
          AND persona_id IS NULL
          AND source_type = 'history'
        ORDER BY created_at DESC
      `;
    }
    return await sql<Array<{ document_id: number; document_name: string }>>`
      SELECT document_id, document_name
      FROM documents
      WHERE server_id = ${serverId}
        AND persona_id = ${personaId}
        AND source_type = 'history'
      ORDER BY created_at DESC
    `;
  }

  async personaIdsWithHistoryDocuments(serverId: number): Promise<Set<number>> {
    try {
      const rows = await sql<Array<{ persona_id: number | string }>>`
        SELECT DISTINCT persona_id
        FROM documents
        WHERE server_id = ${serverId}
          AND persona_id IS NOT NULL
          AND source_type = 'history'
      `;
      return new Set(rows.map((row) => Number(row.persona_id)));
    } catch (error) {
      log.error(`Error loading persona ids with history documents for server ${serverId}:`, error);
      return new Set();
    }
  }

  async removeHistoryDocument(documentId: number, serverId: number, personaId: number | null): Promise<string | null> {
    const rows =
      personaId === null
        ? await sql`
            DELETE FROM documents
            WHERE document_id = ${documentId}
              AND server_id = ${serverId}
              AND persona_id IS NULL
              AND source_type = 'history'
            RETURNING document_name
          `
        : await sql`
            DELETE FROM documents
            WHERE document_id = ${documentId}
              AND server_id = ${serverId}
              AND persona_id = ${personaId}
              AND source_type = 'history'
            RETURNING document_name
          `;
    return (rows[0]?.document_name as string | undefined) ?? null;
  }

  async removeByIdWithLineage(
    memoryId: number,
    serverId: number,
    personaLineageId: number,
  ): Promise<{ server_memory_id: number; content: string; user_id: number } | null> {
    const [row] = await sql`
      DELETE FROM server_memories
      WHERE server_memory_id = ${memoryId}
        AND server_id = ${serverId}
        AND persona_lineage_id = ${personaLineageId}
      RETURNING server_memory_id, content, user_id
    `;
    return row
      ? {
          server_memory_id: row.server_memory_id as number,
          content: row.content as string,
          user_id: row.user_id as number,
        }
      : null;
  }

  async updateByIdWithLineage(
    memoryId: number,
    content: string,
    serverId: number,
    personaLineageId: number,
  ): Promise<{ server_memory_id: number; content: string; user_id: number } | null> {
    return await sql.transaction(async (tx) => {
      const [previous] = await tx`SELECT content FROM server_memories WHERE server_memory_id = ${memoryId} FOR UPDATE`;
      if (!previous) return null;
      const [row] = await tx`
      UPDATE server_memories
      SET content = ${content}, updated_at = CURRENT_TIMESTAMP
      WHERE server_memory_id = ${memoryId}
        AND server_id = ${serverId}
        AND persona_lineage_id = ${personaLineageId}
      RETURNING server_memory_id, content, user_id
    `;
      if (row)
        await memoryDecayRepository.deleteVectorsForEdit(
          tx,
          { kind: "server", id: memoryId },
          previous.content,
          content,
        );
      return row
        ? {
            server_memory_id: row.server_memory_id as number,
            content: row.content as string,
            user_id: row.user_id as number,
          }
        : null;
    });
  }

  private async addServerMemoryRow(
    serverId: number,
    personaId: number,
    personaLineageId: number,
    taughtByUserId: number,
    content: string,
    channelDiscIds: string[],
    manuallyWritten: boolean,
  ): Promise<ServerMemoryRow | null> {
    try {
      const [newMemory] = await sql`
        INSERT INTO server_memories (server_id, persona_id, persona_lineage_id, user_id, content, channel_disc_ids, manually_written)
        VALUES (
          ${serverId}, ${personaId}, ${personaLineageId}, ${taughtByUserId}, ${content},
          ${sql.array(channelDiscIds, "TEXT")}, ${manuallyWritten}
        )
        RETURNING *
      `;

      const validatedMemory = serverMemorySchema.safeParse(newMemory);
      if (!validatedMemory.success) {
        const context: ErrorContext = {
          serverId,
          personaId,
          userId: taughtByUserId,
          errorType: "SchemaValidationError",
          metadata: {
            operation: "addServerMemoryByTomori",
            contentAttempted: content.substring(0, 100),
            validationErrors: validatedMemory.error.flatten(),
          },
        };
        await log.error(
          `Failed to validate new server memory for server ID ${serverId}`,
          validatedMemory.error,
          context,
        );
        return null;
      }

      log.success(
        `Tomori successfully saved a new server memory (ID: ${validatedMemory.data.server_memory_id}) for server ID ${serverId}, tomori ID ${personaId}, taught by user ID ${taughtByUserId}.`,
      );
      return validatedMemory.data;
    } catch (error) {
      const context: ErrorContext = {
        serverId,
        personaId,
        userId: taughtByUserId,
        errorType: "DatabaseInsertError",
        metadata: {
          operation: "addServerMemoryByTomori",
          contentAttempted: content.substring(0, 100),
        },
      };
      await log.error(`Error adding server memory for server ID ${serverId}`, error, context);
      return null;
    }
  }
  async addWithEviction(
    serverId: number,
    personaId: number,
    personaLineageId: number,
    taughtByUserId: number,
    content: string,
    embeddingResolved: boolean,
    channelDiscIds: string[] = [],
  ): Promise<MemorySaveResult<ServerMemoryRow>> {
    const validation = validateMemoryContent(content);
    if (!validation.isValid) throw new Error(`Invalid memory content: ${validation.error}`);
    const limit = getMemoryLimits().maxServerMemories;
    const result = await sql.transaction(async (tx): Promise<MemorySaveResult<ServerMemoryRow>> => {
      const [owner] = await tx`SELECT server_id FROM servers WHERE server_id = ${serverId} FOR UPDATE`;
      if (!owner) throw new Error("Memory owner does not exist");
      const [count] = await tx`SELECT count(*) AS count FROM server_memories
        WHERE server_id = ${serverId} AND persona_lineage_id = ${personaLineageId}`;
      const currentCount = Number(count.count);
      let evicted: { id: number; content: string; decay_days: number } | null = null;
      if (currentCount >= limit) {
        if (!isMemoryDecayEnabled() || !isRagAvailable() || !embeddingResolved)
          return { status: "refused", currentCount, limit };
        const [candidate] = await tx`
          SELECT m.server_memory_id AS id, m.content, m.decay_days FROM server_memories m
          WHERE m.server_id = ${serverId} AND m.persona_lineage_id = ${personaLineageId}
            AND NOT m.manually_written AND m.decay_days >= ${MEMORY_DORMANT_DAYS}
          ORDER BY m.reinforced_on ASC NULLS FIRST, m.created_at ASC, m.server_memory_id ASC
          LIMIT 1 FOR UPDATE
        `;
        if (!candidate) return { status: "refused", currentCount, limit };
        evicted = { id: candidate.id, content: candidate.content, decay_days: candidate.decay_days };
        await tx`DELETE FROM server_memories WHERE server_memory_id = ${evicted.id}`;
      }
      const [inserted] = await tx`INSERT INTO server_memories
        (server_id, persona_id, persona_lineage_id, user_id, content, channel_disc_ids, manually_written)
        VALUES (${serverId}, ${personaId}, ${personaLineageId}, ${taughtByUserId}, ${content}, ${sql.array(channelDiscIds, "TEXT")}, false)
        RETURNING *`;
      return { status: "saved", memory: serverMemorySchema.parse(inserted), evicted };
    });
    if (result.status === "saved") {
      const [server] = await sql`SELECT server_disc_id FROM servers WHERE server_id = ${serverId}`;
      if (server) invalidateTomoriStateCache(server.server_disc_id);
    }
    return result;
  }
}

export const serverMemoryRepository = new ServerMemoryRepository();
