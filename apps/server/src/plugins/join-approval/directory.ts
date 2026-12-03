import type { Kysely } from "kysely";
import type { Logger } from "log4js";
import type { Bot } from "qq-official-bot";

import type { DatabaseSchema } from "@/libs/database";

import type { JoinApprovalKnownGroupRow } from "./types";

const TABLE_NAME = "join_approval_known_groups";
const NAME_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;

export type JoinApprovalDirectoryOptions = {
    readonly db: Kysely<DatabaseSchema>;
    readonly bot: Bot;
    readonly logger: Logger;
};

/**
 * 记录机器人见过的群，并用 QQ 群信息补齐真实群名。
 * 群名是白名单能力；读取失败时保留空值，由 API 回退为掩码 openid。
 */
export class JoinApprovalDirectory {
    readonly #db: Kysely<DatabaseSchema>;
    readonly #bot: Bot;
    readonly #logger: Logger;
    readonly #refreshing = new Set<string>();

    constructor(options: JoinApprovalDirectoryOptions) {
        this.#db = options.db;
        this.#bot = options.bot;
        this.#logger = options.logger;
    }

    async observe(groupId: string): Promise<void> {
        try {
            await this.#observe(groupId);
        } catch (error) {
            this.#logger.error(
                `Failed to record known join approval group: ${
                    error instanceof Error ? error.message : String(error)
                }`
            );
        }
    }

    async #observe(groupId: string): Promise<void> {
        const now = new Date().toISOString();
        await this.#db
            .insertInto(TABLE_NAME)
            .values({
                group_id: groupId,
                group_name: null,
                last_seen_at: now,
                name_updated_at: null,
            })
            .onConflict((conflict) =>
                conflict.column("group_id").doUpdateSet({
                    last_seen_at: now,
                })
            )
            .execute();

        const row = await this.#db
            .selectFrom(TABLE_NAME)
            .select("name_updated_at")
            .where("group_id", "=", groupId)
            .executeTakeFirst();
        if (row === undefined) {
            return;
        }
        const lastRefresh = row.name_updated_at;
        if (
            lastRefresh !== null &&
            Date.now() - Date.parse(lastRefresh) < NAME_REFRESH_INTERVAL_MS
        ) {
            return;
        }
        if (this.#refreshing.has(groupId)) {
            return;
        }
        this.#refreshing.add(groupId);
        try {
            await this.#refreshName(groupId, now);
        } finally {
            this.#refreshing.delete(groupId);
        }
    }

    list(): Promise<JoinApprovalKnownGroupRow[]> {
        return this.#db
            .selectFrom(TABLE_NAME)
            .selectAll()
            .orderBy("last_seen_at", "desc")
            .execute();
    }

    async #refreshName(groupId: string, now: string): Promise<void> {
        let name: string | null | undefined;
        try {
            const info = await this.#bot.getGroupInfo(groupId);
            name =
                info.group_name.trim() === ""
                    ? null
                    : info.group_name.trim();
        } catch (error) {
            this.#logger.debug(
                `Failed to read group name for ${groupId}: ${
                    error instanceof Error ? error.message : String(error)
                }`
            );
        }
        await this.#db
            .updateTable(TABLE_NAME)
            .set(
                name === undefined
                    ? { name_updated_at: now }
                    : { group_name: name, name_updated_at: now }
            )
            .where("group_id", "=", groupId)
            .execute();
    }
}
