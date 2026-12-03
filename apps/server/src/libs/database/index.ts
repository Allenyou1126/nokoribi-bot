import { mkdir } from "node:fs/promises";
import path from "node:path";

import SQLite from "better-sqlite3";
import { Kysely, SqliteDialect } from "kysely";
import type { Logger } from "log4js";

import { getConfig, getConfigDir } from "@/libs/config";
import { getLogger } from "@/libs/logger";

import { SchemaRegistry } from "./schema";
import type { DatabaseSchema } from "./schema";

export * from "./schema";

const BUSY_TIMEOUT_MS = 5000;
const MEMORY_FILE = ":memory:";

/** 已初始化的数据库连接及少量运行时信息。 */
export type Database = {
    readonly driver: "sqlite";
    readonly file: string;
    readonly db: Kysely<DatabaseSchema>;
    readonly schemas: SchemaRegistry;
    readonly ping: () => Promise<number>;
    readonly migrate: () => Promise<void>;
    readonly close: () => Promise<void>;
};

let databaseInstance: Database | undefined;

/** 相对路径以配置文件所在目录为基准，便于在 Monorepo 子包内启动。 */
function resolveDatabaseFile(file: string): string {
    if (file === MEMORY_FILE || path.isAbsolute(file)) {
        return file;
    }
    return path.resolve(getConfigDir(), file);
}

async function ensureDatabaseDirectory(file: string): Promise<void> {
    if (file === MEMORY_FILE) {
        return;
    }
    try {
        await mkdir(path.dirname(file), { recursive: true });
    } catch (error) {
        throw new Error(`Failed to create database directory for "${file}".`, {
            cause: error,
        });
    }
}

function createKysely(file: string): Kysely<DatabaseSchema> {
    const sqlite = new SQLite(file, { timeout: BUSY_TIMEOUT_MS });

    try {
        sqlite.pragma("journal_mode = WAL");
        sqlite.pragma("synchronous = NORMAL");
        sqlite.pragma("foreign_keys = ON");
    } catch (error) {
        sqlite.close();
        throw error;
    }

    return new Kysely<DatabaseSchema>({
        dialect: new SqliteDialect({ database: sqlite }),
    });
}

async function measurePing(db: Kysely<DatabaseSchema>): Promise<number> {
    const startedAt = performance.now();
    await db
        .selectNoFrom((expression) => expression.val(1).as("ok"))
        .executeTakeFirstOrThrow();
    return performance.now() - startedAt;
}

async function migrateSchemas(
    schemas: SchemaRegistry,
    logger: Logger
): Promise<void> {
    logger.info("Migrating database schemas...");
    const applied = await schemas.migrateToLatest();

    for (const item of applied) {
        logger.info(
            `Applied schema "${item.schema}" migration "${item.migration}".`
        );
    }
    if (applied.length === 0) {
        logger.info(
            schemas.list().length === 0
                ? "No module schemas registered."
                : "Database schema is up to date."
        );
    }
}

/**
 * 打开 SQLite 数据库连接。
 *
 * 只负责建立连接与基础 PRAGMA；模块 schema 在插件初始化时注册，随后由
 * `Database.migrate()` 统一执行迁移。
 */
export async function initDatabase(): Promise<Database> {
    if (databaseInstance !== undefined) {
        return databaseInstance;
    }

    const logger = getLogger("database");
    const file = resolveDatabaseFile(getConfig().database.file);
    await ensureDatabaseDirectory(file);

    const db = createKysely(file);
    try {
        await measurePing(db);
    } catch (error) {
        await Promise.allSettled([db.destroy()]);
        throw new Error(`Failed to initialize SQLite database "${file}".`, {
            cause: error,
        });
    }

    const schemas = new SchemaRegistry(db);
    const database: Database = {
        driver: "sqlite",
        file,
        db,
        schemas,
        ping: () => measurePing(db),
        migrate: () => migrateSchemas(schemas, logger),
        close: () => db.destroy(),
    };
    databaseInstance = database;
    logger.info(`SQLite database ready at ${file}`);
    return database;
}

/** 获取已初始化的数据库；未初始化时抛错，避免调用方拿到半成品连接。 */
export function getDatabase(): Database {
    if (databaseInstance === undefined) {
        throw new Error("Database has not been initialized.");
    }
    return databaseInstance;
}

/** 关闭数据库连接；重复调用安全。 */
export async function closeDatabase(): Promise<void> {
    const database = databaseInstance;
    databaseInstance = undefined;
    if (database === undefined) {
        return;
    }
    await database.close();
    getLogger("database").info("SQLite database closed.");
}
