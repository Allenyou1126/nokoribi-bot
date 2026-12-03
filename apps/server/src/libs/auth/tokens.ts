import { createHash, randomBytes } from "node:crypto";

const TOKEN_PREFIX = "nkb_";
const TOKEN_BYTES = 32;
const TOKEN_HINT_LENGTH = 12;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

/** 生成新的不透明 API Token。 */
export function createTokenValue(): string {
    return `${TOKEN_PREFIX}${randomBytes(TOKEN_BYTES).toString("base64url")}`;
}

/** 计算 Token 的 SHA-256 哈希；数据库只保存该值。 */
export function hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}

/** 取 Token 前缀用于列表与审计，不暴露完整 Token。 */
export function createTokenHint(token: string): string {
    return token.slice(0, TOKEN_HINT_LENGTH);
}

/** 把 long openid 脱敏成可展示的短串。 */
export function maskOpenId(openid: string): string {
    if (openid.length <= 8) {
        return "****";
    }
    return `${openid.slice(0, 4)}…${openid.slice(-4)}`;
}

/** 当前时间的 ISO 字符串。 */
export function nowIso(): string {
    return new Date().toISOString();
}

/** 计算 TTL 后的过期时间；0 表示永久。 */
export function addDaysIso(days: number): string | null {
    if (days <= 0) {
        return null;
    }
    return new Date(Date.now() + days * MILLISECONDS_PER_DAY).toISOString();
}

/** 判断过期时间是否已到；null 表示永久。 */
export function isExpired(expiresAt: string | null, now = Date.now()): boolean {
    if (expiresAt === null) {
        return false;
    }
    const parsed = Date.parse(expiresAt);
    return Number.isFinite(parsed) && parsed <= now;
}
