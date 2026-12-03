import { FurryImageAdminError } from "./admin-types";

const MAX_NAME_LENGTH = 100;
const MAX_ALIAS_LENGTH = 100;
const UNIQUE_CONSTRAINT_PREFIX = "SQLITE_CONSTRAINT";

export type AliasRow = {
    readonly alias: string;
    readonly furry_id: number;
};

type ErrorWithCode = Error & {
    readonly code?: unknown;
};

export function normalizeName(value: string): string {
    const name = value.trim();
    if (name === "") {
        throw new FurryImageAdminError("invalid", "Name must not be empty.");
    }
    if (name.length > MAX_NAME_LENGTH) {
        throw new FurryImageAdminError(
            "invalid",
            `Name must be at most ${MAX_NAME_LENGTH} characters.`
        );
    }
    return name;
}

export function normalizeAlias(value: string): string {
    const alias = value.trim();
    if (alias === "") {
        throw new FurryImageAdminError("invalid", "Alias must not be empty.");
    }
    if (alias.length > MAX_ALIAS_LENGTH) {
        throw new FurryImageAdminError(
            "invalid",
            `Alias must be at most ${MAX_ALIAS_LENGTH} characters.`
        );
    }
    return alias;
}

export function isUniqueConstraintError(error: unknown): boolean {
    if (!(error instanceof Error) || !("code" in error)) {
        return false;
    }
    const { code } = error as ErrorWithCode;
    return (
        typeof code === "string" && code.startsWith(UNIQUE_CONSTRAINT_PREFIX)
    );
}

export function groupAliases(rows: readonly AliasRow[]): Map<number, string[]> {
    const grouped = new Map<number, string[]>();
    for (const row of rows) {
        const aliases = grouped.get(row.furry_id) ?? [];
        aliases.push(row.alias);
        grouped.set(row.furry_id, aliases);
    }
    return grouped;
}
