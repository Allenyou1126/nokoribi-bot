import type { Kysely } from "kysely";

/**
 * 全局数据库表结构。
 *
 * 迁移记录表由框架维护；每个模块通过 `declare module "@/libs/database"`
 * 声明合并自己的表，从而在整个应用内共享同一份 Kysely 类型。
 */
// oxlint-disable-next-line typescript/consistent-type-definitions -- 声明合并必须使用 interface
export interface DatabaseSchema {
    nokoribi_schema_migrations: {
        schema_name: string;
        migration_name: string;
        migrated_at: string;
    };
}

/** 单个模块迁移；只允许使用 Kysely 的 schema builder 修改结构。 */
export type SchemaMigration = {
    readonly up: (db: Kysely<DatabaseSchema>) => Promise<void>;
};

/** 模块注册的 schema：命名空间 + 按书写顺序执行的迁移。 */
export type SchemaDefinition = {
    readonly name: string;
    readonly migrations: Record<string, SchemaMigration>;
};

/** 某个 schema 的迁移状态。 */
export type SchemaStatus = {
    readonly name: string;
    readonly applied: readonly string[];
    readonly pending: readonly string[];
};

/** 一次 `migrateToLatest()` 中实际执行的迁移。 */
export type AppliedMigration = {
    readonly schema: string;
    readonly migration: string;
};

const MIGRATION_TABLE = "nokoribi_schema_migrations";
const MIGRATION_TABLE_PK = "nokoribi_schema_migrations_pk";

/**
 * 模块 schema 注册表。
 *
 * 设计参考 Fraq.js 的 `plugin-kysely`：模块各自注册 schema 与迁移，
 * 框架在启动阶段统一执行。
 *
 * 每个模块在初始化阶段注册自己的 schema 与迁移；框架在全部模块加载完成后
 * 调用 `migrateToLatest()`，按注册顺序逐条执行尚未应用的迁移。迁移记录以
 * `schema_name + migration_name` 为主键，因此不同模块可以使用同名迁移。
 */
export class SchemaRegistry {
    readonly #schemas = new Map<string, SchemaDefinition>();
    readonly #db: Kysely<DatabaseSchema>;

    constructor(db: Kysely<DatabaseSchema>) {
        this.#db = db;
    }

    register(schema: SchemaDefinition): void {
        if (schema.name.trim() === "") {
            throw new Error("Schema name must not be empty.");
        }
        if (this.#schemas.has(schema.name)) {
            throw new Error(
                `Schema "${schema.name}" has already been registered.`
            );
        }
        this.#schemas.set(schema.name, {
            name: schema.name,
            migrations: { ...schema.migrations },
        });
    }

    get(name: string): SchemaDefinition | undefined {
        return this.#schemas.get(name);
    }

    list(): readonly SchemaDefinition[] {
        return [...this.#schemas.values()];
    }

    /** 依次执行所有 schema 中尚未应用的迁移，返回实际执行的条目。 */
    async migrateToLatest(): Promise<readonly AppliedMigration[]> {
        await this.#ensureMigrationTable();

        const applied: AppliedMigration[] = [];
        for (const schema of this.#schemas.values()) {
            const appliedNames = new Set(
                // oxlint-disable-next-line no-await-in-loop -- schema 必须按注册顺序串行迁移
                await this.#getAppliedMigrations(schema.name)
            );
            for (const [migrationName, migration] of Object.entries(
                schema.migrations
            )) {
                if (appliedNames.has(migrationName)) {
                    continue;
                }
                // oxlint-disable-next-line no-await-in-loop -- 迁移必须按书写顺序串行执行
                await this.#apply(schema.name, migrationName, migration);
                applied.push({ schema: schema.name, migration: migrationName });
            }
        }
        return applied;
    }

    /** 查询全部或单个 schema 的已应用与待应用迁移。 */
    async getStatus(schemaName?: string): Promise<readonly SchemaStatus[]> {
        await this.#ensureMigrationTable();

        const schemas =
            schemaName === undefined
                ? [...this.#schemas.values()]
                : [this.#requireSchema(schemaName)];
        const status: SchemaStatus[] = [];

        for (const schema of schemas) {
            const appliedSet = new Set(
                // oxlint-disable-next-line no-await-in-loop -- 逐个 schema 查询，保持结果顺序稳定
                await this.#getAppliedMigrations(schema.name)
            );
            const migrationNames = Object.keys(schema.migrations);
            status.push({
                name: schema.name,
                applied: migrationNames.filter((name) => appliedSet.has(name)),
                pending: migrationNames.filter((name) => !appliedSet.has(name)),
            });
        }
        return status;
    }

    async #apply(
        schemaName: string,
        migrationName: string,
        migration: SchemaMigration
    ): Promise<void> {
        try {
            await this.#db.transaction().execute(async (transaction) => {
                await migration.up(transaction);
                await transaction
                    .insertInto(MIGRATION_TABLE)
                    .values({
                        schema_name: schemaName,
                        migration_name: migrationName,
                        migrated_at: new Date().toISOString(),
                    })
                    .execute();
            });
        } catch (error) {
            throw new Error(
                `Failed to apply schema "${schemaName}" migration "${migrationName}".`,
                { cause: error }
            );
        }
    }

    async #ensureMigrationTable(): Promise<void> {
        await this.#db.schema
            .createTable(MIGRATION_TABLE)
            .ifNotExists()
            .addColumn("schema_name", "text", (column) => column.notNull())
            .addColumn("migration_name", "text", (column) => column.notNull())
            .addColumn("migrated_at", "text", (column) => column.notNull())
            .addPrimaryKeyConstraint(MIGRATION_TABLE_PK, [
                "schema_name",
                "migration_name",
            ])
            .execute();
    }

    async #getAppliedMigrations(schemaName: string): Promise<string[]> {
        const rows = await this.#db
            .selectFrom(MIGRATION_TABLE)
            .select("migration_name")
            .where("schema_name", "=", schemaName)
            .execute();

        return rows.map((row) => row.migration_name);
    }

    #requireSchema(name: string): SchemaDefinition {
        const schema = this.#schemas.get(name);
        if (schema === undefined) {
            throw new Error(`Schema "${name}" has not been registered.`);
        }
        return schema;
    }
}
