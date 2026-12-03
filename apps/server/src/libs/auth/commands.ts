import type { CommandRegistry, CommandSession } from "@/libs/command";
import { param } from "@/libs/command";
import { getConfig } from "@/libs/config";
import { getDatabase } from "@/libs/database";
import { getLogger } from "@/libs/logger";

import { getTokenStatus, issueToken, revokeToken } from "./service";
import type { AuthTokenInfo } from "./types";
import { maskOpenId } from "./tokens";

const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const MAX_ISSUES_PER_WINDOW = 5;

type AuthCommandSession = CommandSession & {
    readonly message_type?: string;
    readonly sub_type?: string;
    readonly sender?: {
        readonly user_openid?: string;
        readonly user_id?: string;
    };
};

const issueHistory = new Map<string, number[]>();

function asAuthSession(session: CommandSession): AuthCommandSession {
    return session as AuthCommandSession;
}

function privateOpenId(session: CommandSession): string | undefined {
    const event = asAuthSession(session);
    if (event.message_type !== "private" || event.sub_type === "direct") {
        return undefined;
    }
    const openid = event.sender?.user_openid?.trim();
    return openid === undefined || openid === "" ? undefined : openid;
}

function canIssue(openid: string): boolean {
    const now = Date.now();
    const history = (issueHistory.get(openid) ?? []).filter(
        (timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS
    );
    if (history.length >= MAX_ISSUES_PER_WINDOW) {
        issueHistory.set(openid, history);
        return false;
    }
    history.push(now);
    issueHistory.set(openid, history);
    return true;
}

function formatTimestamp(value: string | null): string {
    if (value === null) {
        return "永久";
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return value;
    }
    return `${date.toISOString().replace("T", " ").slice(0, 19)} UTC`;
}

function formatStatus(status: AuthTokenInfo): string {
    const lastUsed =
        status.lastUsedAt === null ? "从未" : formatTimestamp(status.lastUsedAt);
    return [
        `当前 Token：${status.hint}…`,
        `签发：${formatTimestamp(status.createdAt)}`,
        `过期：${formatTimestamp(status.expiresAt)}`,
        `最后使用：${lastUsed}`,
        "",
        "使用 /token new 重签（旧 Token 会失效），/token revoke 吊销。",
    ].join("\n");
}

async function replyPrivateOnly(session: CommandSession): Promise<void> {
    await session.reply("请私聊我使用该命令。");
}

async function issueAndReply(
    session: CommandSession,
    openid: string,
    reissued: boolean
): Promise<void> {
    if (!canIssue(openid)) {
        await session.reply("签发过于频繁，请稍后再试。");
        return;
    }

    const config = getConfig();
    const result = await issueToken(
        getDatabase().db,
        {
            appId: config.qq.appId,
            openid,
            ttlDays: config.auth.tokenTtlDays,
        }
    );
    getLogger("auth").info(
        `Issued API token for ${maskOpenId(openid)}${reissued ? " (rotated)" : ""}.`
    );
    await session.reply(
        [
            reissued
                ? "已重签 API Token（旧 Token 已失效）："
                : "已签发 API Token：",
            result.token,
            "",
            "在 Dashboard 登录页输入该 Token；API 调用使用 Authorization: Bearer <token>。",
            "Token 只显示这一次，请勿转发。",
        ].join("\n")
    );
}

async function replyStatus(
    session: CommandSession,
    status: AuthTokenInfo | undefined
): Promise<void> {
    await session.reply(
        status === undefined
            ? "当前没有 Token，发送 /token 获取。"
            : formatStatus(status)
    );
}

async function revokeAndReply(
    session: CommandSession,
    openid: string
): Promise<void> {
    const config = getConfig();
    const revoked = await revokeToken(
        getDatabase().db,
        config.qq.appId,
        openid
    );
    await session.reply(
        revoked ? "Token 已吊销。" : "当前没有可吊销的 Token。"
    );
}

async function handleTokenStatusAction(
    session: CommandSession,
    openid: string,
    action: "new" | "revoke" | "status" | undefined
): Promise<void> {
    const config = getConfig();
    const status = await getTokenStatus(
        getDatabase().db,
        config.qq.appId,
        openid
    );

    if (action === "new") {
        await issueAndReply(session, openid, status !== undefined);
        return;
    }

    if (action === "status") {
        await replyStatus(session, status);
        return;
    }

    if (status !== undefined) {
        await replyStatus(session, status);
        return;
    }

    await issueAndReply(session, openid, false);
}

async function dispatchTokenAction(
    session: CommandSession,
    openid: string,
    action: "new" | "revoke" | "status" | undefined
): Promise<void> {
    if (action === "revoke") {
        await revokeAndReply(session, openid);
        return;
    }
    await handleTokenStatusAction(session, openid, action);
}

async function handleTokenCommand(
    session: CommandSession,
    action: "new" | "revoke" | "status" | undefined
): Promise<void> {
    const openid = privateOpenId(session);
    if (openid === undefined) {
        await replyPrivateOnly(session);
        return;
    }
    await dispatchTokenAction(session, openid, action);
}

/** 注册 Token 相关私聊命令。 */
export function registerAuthCommands(cmd: CommandRegistry): void {
    cmd.command("token", /^token(?:\s+(?<action>new|revoke|status))?$/iu)
        .describe("签发、查看或吊销 API Token")
        .alias("令牌")
        .arg(
            "action",
            param.union("new", "revoke", "status").optional()
        )
        .execute(async (session, { action }) => {
            await handleTokenCommand(session, action);
        });

    cmd.command("whoami")
        .describe("查看当前 QQ OpenID")
        .alias("我是谁")
        .execute(async (session) => {
            const openid = privateOpenId(session);
            if (openid === undefined) {
                await replyPrivateOnly(session);
                return;
            }
            await session.reply(`你的 QQ OpenID：\n${openid}`);
        });
}
