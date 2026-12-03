import type { Kysely } from "kysely";

import type { DatabaseSchema, SchemaRegistry } from "@/libs/database";

const SCHEMA_NAME = "auth";
const CREATE_TABLES_MIGRATION = "001_create_auth_tables";
const ADD_SUPER_USER_MIGRATION = "002_add_super_user";
const ALIGN_SUPERUSER_MIGRATION = "003_align_superuser_and_roles";
const LEGACY_BOOTSTRAP_KEY = "bootstrap_admin_user_id";
const LEGACY_ADMIN_ROLE = "admin";
const FINE_GRAINED_AUTH_ROLES = [
    "auth-user-read",
    "auth-role-read",
    "auth-role-manage",
    "auth-superuser-manage",
] as const;

/** `auth_users` 的一行。 */
export type AuthUserRow = {
    id: string;
    qq_app_id: string;
    openid: string;
    source: string;
    /** SQLite 布尔值：1 表示跳过所有权限校验。 */
    super_user: number;
    created_at: string;
    updated_at: string;
};

/** `auth_user_roles` 的一行。 */
export type AuthUserRoleRow = {
    user_id: string;
    role: string;
    granted_by: string | null;
    granted_at: string;
};

/** `auth_tokens` 的一行；只保存哈希，不保存明文。 */
export type AuthTokenRow = {
    user_id: string;
    token_hash: string;
    token_hint: string;
    created_at: string;
    expires_at: string | null;
    last_used_at: string | null;
};

/** `auth_system_state` 的一行。 */
export type AuthSystemStateRow = {
    key: string;
    value: string;
    updated_at: string;
};

declare module "@/libs/database" {
    // oxlint-disable-next-line typescript/consistent-type-definitions -- 声明合并必须使用 interface
    interface DatabaseSchema {
        auth_users: AuthUserRow;
        auth_user_roles: AuthUserRoleRow;
        auth_tokens: AuthTokenRow;
        auth_system_state: AuthSystemStateRow;
    }
}

async function createUsersTable(db: Kysely<DatabaseSchema>): Promise<void> {
    await db.schema
        .createTable("auth_users")
        .addColumn("id", "text", (column) => column.primaryKey())
        .addColumn("qq_app_id", "text", (column) => column.notNull())
        .addColumn("openid", "text", (column) => column.notNull())
        .addColumn("source", "text", (column) =>
            column.notNull().defaultTo("c2c")
        )
        .addColumn("created_at", "text", (column) => column.notNull())
        .addColumn("updated_at", "text", (column) => column.notNull())
        .addUniqueConstraint("auth_users_identity_unique", [
            "qq_app_id",
            "openid",
            "source",
        ])
        .execute();
}

async function createUserRolesTable(db: Kysely<DatabaseSchema>): Promise<void> {
    await db.schema
        .createTable("auth_user_roles")
        .addColumn("user_id", "text", (column) => column.notNull())
        .addColumn("role", "text", (column) => column.notNull())
        .addColumn("granted_by", "text")
        .addColumn("granted_at", "text", (column) => column.notNull())
        .addPrimaryKeyConstraint("auth_user_roles_pk", ["user_id", "role"])
        .addForeignKeyConstraint(
            "auth_user_roles_user_fk",
            ["user_id"],
            "auth_users",
            ["id"],
            (constraint) => constraint.onDelete("cascade")
        )
        .addForeignKeyConstraint(
            "auth_user_roles_granted_by_fk",
            ["granted_by"],
            "auth_users",
            ["id"],
            (constraint) => constraint.onDelete("set null")
        )
        .execute();

    await db.schema
        .createIndex("auth_user_roles_role_idx")
        .on("auth_user_roles")
        .column("role")
        .execute();
}

async function createTokensTable(db: Kysely<DatabaseSchema>): Promise<void> {
    await db.schema
        .createTable("auth_tokens")
        .addColumn("user_id", "text", (column) => column.primaryKey())
        .addColumn("token_hash", "text", (column) => column.notNull())
        .addColumn("token_hint", "text", (column) => column.notNull())
        .addColumn("created_at", "text", (column) => column.notNull())
        .addColumn("expires_at", "text")
        .addColumn("last_used_at", "text")
        .addForeignKeyConstraint(
            "auth_tokens_user_fk",
            ["user_id"],
            "auth_users",
            ["id"],
            (constraint) => constraint.onDelete("cascade")
        )
        .execute();

    await db.schema
        .createIndex("auth_tokens_token_hash_unique")
        .on("auth_tokens")
        .column("token_hash")
        .unique()
        .execute();
}

async function createSystemStateTable(
    db: Kysely<DatabaseSchema>
): Promise<void> {
    await db.schema
        .createTable("auth_system_state")
        .addColumn("key", "text", (column) => column.primaryKey())
        .addColumn("value", "text", (column) => column.notNull())
        .addColumn("updated_at", "text", (column) => column.notNull())
        .execute();
}

async function addSuperUserColumn(
    db: Kysely<DatabaseSchema>
): Promise<void> {
    await db.schema
        .alterTable("auth_users")
        .addColumn("super_user", "integer", (column) =>
            column.notNull().defaultTo(0)
        )
        .execute();
}

async function promoteBootstrapUser(
    db: Kysely<DatabaseSchema>
): Promise<void> {
    const marker = await db
        .selectFrom("auth_system_state")
        .select("value")
        .where("key", "=", LEGACY_BOOTSTRAP_KEY)
        .executeTakeFirst();
    if (marker === undefined) {
        return;
    }
    await db
        .updateTable("auth_users")
        .set({ super_user: 1 })
        .where("id", "=", marker.value)
        .execute();
}

async function ensureAtLeastOneSuperUser(
    db: Kysely<DatabaseSchema>
): Promise<void> {
    const existing = await db
        .selectFrom("auth_users")
        .select("id")
        .where("super_user", "=", 1)
        .limit(1)
        .executeTakeFirst();
    if (existing !== undefined) {
        return;
    }

    const admin = await db
        .selectFrom("auth_user_roles")
        .select("user_id")
        .where("role", "=", LEGACY_ADMIN_ROLE)
        .orderBy("granted_at", "asc")
        .limit(1)
        .executeTakeFirst();
    const fallback = await db
        .selectFrom("auth_users")
        .select("id")
        .orderBy("created_at", "asc")
        .limit(1)
        .executeTakeFirst();
    const candidate = admin?.user_id ?? fallback?.id;
    if (candidate === undefined) {
        return;
    }

    await db
        .updateTable("auth_users")
        .set({ super_user: 1 })
        .where("id", "=", candidate)
        .execute();
    await db
        .insertInto("auth_system_state")
        .values({
            key: LEGACY_BOOTSTRAP_KEY,
            value: candidate,
            updated_at: new Date().toISOString(),
        })
        .onConflict((conflict) => conflict.column("key").doNothing())
        .execute();
}

async function splitLegacyAdminRole(
    db: Kysely<DatabaseSchema>
): Promise<void> {
    const adminRoles = await db
        .selectFrom("auth_user_roles")
        .selectAll()
        .where("role", "=", LEGACY_ADMIN_ROLE)
        .execute();
    if (adminRoles.length === 0) {
        return;
    }

    const mapped = adminRoles.flatMap((row) =>
        FINE_GRAINED_AUTH_ROLES.map((role) => ({
            user_id: row.user_id,
            role,
            granted_by: row.granted_by,
            granted_at: row.granted_at,
        }))
    );
    await db
        .insertInto("auth_user_roles")
        .values(mapped)
        .onConflict((conflict) =>
            conflict.columns(["user_id", "role"]).doNothing()
        )
        .execute();
    await db
        .deleteFrom("auth_user_roles")
        .where("role", "=", LEGACY_ADMIN_ROLE)
        .execute();
}

async function alignSuperUserAndRoles(
    db: Kysely<DatabaseSchema>
): Promise<void> {
    await promoteBootstrapUser(db);
    await ensureAtLeastOneSuperUser(db);
    await splitLegacyAdminRole(db);
}

/** 注册认证模块所需的表与迁移。 */
export function registerAuthSchema(schemas: SchemaRegistry): void {
    schemas.register({
        name: SCHEMA_NAME,
        migrations: {
            [CREATE_TABLES_MIGRATION]: {
                async up(db) {
                    await createUsersTable(db);
                    await createUserRolesTable(db);
                    await createTokensTable(db);
                    await createSystemStateTable(db);
                },
            },
            [ADD_SUPER_USER_MIGRATION]: {
                async up(db) {
                    await addSuperUserColumn(db);
                },
            },
            [ALIGN_SUPERUSER_MIGRATION]: {
                async up(db) {
                    await alignSuperUserAndRoles(db);
                },
            },
        },
    });
}
