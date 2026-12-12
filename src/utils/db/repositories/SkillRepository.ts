import type { SQL, TransactionSQL } from "bun";
import { SERVER_SKILL_LIMIT, type ServerSkill, type ServerSkillInput, serverSkillNameKey } from "@/types/serverSkill";
import { sql, withTransientDbRetry } from "@/utils/db/client";

async function lockServer(tx: SQL | TransactionSQL, serverId: number): Promise<void> {
  await tx`SELECT server_id FROM servers WHERE server_id = ${serverId} FOR UPDATE`;
}

function readSkills(client: SQL | TransactionSQL, serverId: number) {
  return client<ServerSkill[]>`
    SELECT skill_id, name, purpose, prompt FROM server_skills
    WHERE server_id = ${serverId} ORDER BY skill_id
  `;
}

function stillPresent(skills: ServerSkill[], original: ServerSkill): boolean {
  return skills.some(
    (skill) =>
      skill.skill_id === original.skill_id &&
      skill.name === original.name &&
      skill.purpose === original.purpose &&
      skill.prompt === original.prompt,
  );
}

function skillRow(serverId: number, { name, purpose, prompt }: ServerSkillInput) {
  return { server_id: serverId, name, name_key: serverSkillNameKey(name), purpose, prompt };
}

export const skillRepository = {
  async list(serverId: number): Promise<ServerSkill[]> {
    return withTransientDbRetry(() => readSkills(sql, serverId), "list server skills");
  },

  async options(serverId: number): Promise<Omit<ServerSkill, "prompt">[]> {
    return withTransientDbRetry(
      () => sql<Omit<ServerSkill, "prompt">[]>`
        SELECT skill_id, name, purpose FROM server_skills
        WHERE server_id = ${serverId} AND purpose <> '' ORDER BY skill_id
      `,
      "list model-invocable skills",
    );
  },

  async findByName(serverId: number, name: string): Promise<ServerSkill | undefined> {
    const [skill] = await withTransientDbRetry(
      () => sql<ServerSkill[]>`
        SELECT skill_id, name, purpose, prompt FROM server_skills
        WHERE server_id = ${serverId} AND name_key = ${serverSkillNameKey(name)}
      `,
      "find server skill",
    );
    return skill;
  },

  async add(serverId: number, skill: ServerSkillInput): Promise<"success" | "duplicate" | "limit"> {
    return sql.transaction(async (tx) => {
      await lockServer(tx, serverId);
      const [row] = await tx`SELECT COUNT(*)::int AS count FROM server_skills WHERE server_id = ${serverId}`;
      if (row.count >= SERVER_SKILL_LIMIT) return "limit";
      const inserted = await tx`
        INSERT INTO server_skills ${tx(skillRow(serverId, skill))}
        ON CONFLICT (server_id, name_key) DO NOTHING
      `;
      return inserted.count ? "success" : "duplicate";
    });
  },

  async edit(
    serverId: number,
    original: ServerSkill,
    skill: ServerSkillInput,
  ): Promise<"success" | "duplicate" | "stale"> {
    return sql.transaction(async (tx) => {
      await lockServer(tx, serverId);
      const current = await readSkills(tx, serverId);
      if (!stillPresent(current, original)) return "stale";
      const key = serverSkillNameKey(skill.name);
      if (current.some((row) => row.skill_id !== original.skill_id && serverSkillNameKey(row.name) === key)) {
        return "duplicate";
      }
      await tx`
        UPDATE server_skills SET name = ${skill.name}, name_key = ${key}, purpose = ${skill.purpose}, prompt = ${skill.prompt}
        WHERE server_id = ${serverId} AND skill_id = ${original.skill_id}
      `;
      return "success";
    });
  },

  async remove(serverId: number, originals: readonly ServerSkill[]): Promise<"success" | "stale"> {
    return sql.transaction(async (tx) => {
      await lockServer(tx, serverId);
      const current = await readSkills(tx, serverId);
      if (!originals.every((original) => stillPresent(current, original))) return "stale";
      await tx`
        DELETE FROM server_skills WHERE server_id = ${serverId}
          AND skill_id = ANY(${tx.array(
            originals.map((skill) => skill.skill_id),
            "INT",
          )})
      `;
      return "success";
    });
  },

  async replace(serverId: number, skills: readonly ServerSkillInput[], tx: SQL | TransactionSQL): Promise<void> {
    if (skills.length > SERVER_SKILL_LIMIT) throw new Error("Server skill limit exceeded");
    await lockServer(tx, serverId);
    await tx`DELETE FROM server_skills WHERE server_id = ${serverId}`;
    if (skills.length) {
      await tx`INSERT INTO server_skills ${tx(skills.map((skill) => skillRow(serverId, skill)))}`;
    }
  },
};
