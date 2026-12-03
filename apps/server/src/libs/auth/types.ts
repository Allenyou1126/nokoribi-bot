import type { Bot } from "qq-official-bot";

/** 已认证的 QQ 用户。 */
export type AuthUser = {
    readonly id: string;
    readonly appId: string;
    readonly openid: string;
    readonly source: string;
    /** 为 true 时跳过所有权限校验（Role 与群权限）。 */
    readonly superUser: boolean;
};

/** Token 的脱敏元信息；不包含明文。 */
export type AuthTokenInfo = {
    readonly hint: string;
    readonly createdAt: string;
    readonly expiresAt: string | null;
    readonly lastUsedAt: string | null;
};

/** `tokenAuth` 成功后写入 Hono context 的认证上下文。 */
export type AuthContext = {
    readonly user: AuthUser;
    readonly roles: readonly string[];
    readonly token: AuthTokenInfo;
};

declare module "hono" {
    // oxlint-disable-next-line typescript/consistent-type-definitions -- 声明合并必须使用 interface
    interface ContextVariableMap {
        /** `withBot` 注入的机器人实例。 */
        bot?: Bot;
        /** `tokenAuth` 成功后注入的 QQ openid。 */
        openId?: string;
        /** `tokenAuth` 成功后注入的用户、角色与 Token 元信息。 */
        auth?: AuthContext;
    }
}
