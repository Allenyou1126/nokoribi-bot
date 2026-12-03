import type { Hono } from "hono";
import { validator } from "hono/validator";
import type { Logger } from "log4js";
import { z } from "zod";

import {
    getGroupPermission,
    GroupPermission,
    requireGroupPermission,
    tokenAuth,
} from "@/libs/auth";
import { badRequest, forbidden, notFound, unauthorized } from "@/libs/auth/responses";

import type { KeywordBombDirectory } from "./directory";
import { KeywordBombConfigError } from "./errors";
import type { KeywordBombStore } from "./store";
import { KEYWORD_BOMB_LIMITS } from "./types";

function maskGroupId(value: string): string {
    return value.length <= 12
        ? value
        : `${value.slice(0, 6)}…${value.slice(-4)}`;
}

const BASE_PATH = "/keyword-bomb/:groupId";

const ConfigUpdateSchema = z.object({
    keywords: z.array(z.string()).optional(),
    delayMinSeconds: z
        .number()
        .int()
        .min(0)
        .max(KEYWORD_BOMB_LIMITS.maxDelaySeconds)
        .optional(),
    delayMaxSeconds: z
        .number()
        .int()
        .min(0)
        .max(KEYWORD_BOMB_LIMITS.maxDelaySeconds)
        .optional(),
    muteSeconds: z
        .number()
        .int()
        .min(KEYWORD_BOMB_LIMITS.minMuteSeconds)
        .max(KEYWORD_BOMB_LIMITS.maxMuteSeconds)
        .optional(),
});

export type KeywordBombApiDependencies = {
    readonly store: KeywordBombStore;
    readonly directory: KeywordBombDirectory;
    readonly cancelGroup: (groupId: string) => void;
    readonly logger: Logger;
};

/** 注册 `/api/keyword-bomb/:groupId` 下的群级配置 API。 */
export function registerKeywordBombRoutes(
    api: Hono,
    dependencies: KeywordBombApiDependencies
): void {
    const authenticate = tokenAuth();
    const requireGroupAdmin = requireGroupPermission({
        source: { kind: "path", name: "groupId" },
        min: GroupPermission.Admin,
    });

    api.get("/keyword-bomb/groups", authenticate, async (c) => {
        const auth = c.get("auth");
        const bot = c.get("bot");
        if (auth === undefined) {
            return unauthorized(c);
        }
        if (bot === undefined) {
            return forbidden(c);
        }

        const known = await dependencies.directory.list();
        const resolved = await Promise.all(
            known.map(async (group) => {
                    if (!auth.user.superUser) {
                        const permission = await getGroupPermission(
                            bot,
                            group.group_id,
                            auth.user.openid
                        );
                        if (
                            permission !== GroupPermission.Admin &&
                            permission !== GroupPermission.Owner
                        ) {
                            return null;
                        }
                    }
                    const config = await dependencies.store.get(
                        group.group_id
                    );
                    return {
                        groupId: group.group_id,
                        name:
                            group.group_name?.trim() ||
                            `群 ${maskGroupId(group.group_id)}`,
                        configured: config !== undefined,
                        updatedAt: group.last_seen_at,
                    };
                })
        );
        const groups = resolved.filter((group) => group !== null);

        return c.json({ groups });
    });

    api.get(BASE_PATH, authenticate, requireGroupAdmin, async (c) => {
        const groupId = c.req.param("groupId");
        const config = await dependencies.store.get(groupId);
        if (config === undefined) {
            return notFound(c, "Keyword bomb config not found.");
        }
        return c.json(config);
    });

    api.put(
        BASE_PATH,
        authenticate,
        requireGroupAdmin,
        validator("json", (value, c) => {
            const result = ConfigUpdateSchema.safeParse(value);
            if (!result.success) {
                return c.json(
                    {
                        error: "Invalid config.",
                        details: z.prettifyError(result.error),
                    },
                    400
                );
            }
            return result.data;
        }),
        async (c) => {
            const groupId = c.req.param("groupId");
            const update = c.req.valid("json");
            const existing = await dependencies.store.get(groupId);
            try {
                const config = await dependencies.store.upsert({
                    groupId,
                    keywords: update.keywords ?? existing?.keywords ?? [],
                    delayMinSeconds:
                        update.delayMinSeconds ?? existing?.delayMinSeconds,
                    delayMaxSeconds:
                        update.delayMaxSeconds ?? existing?.delayMaxSeconds,
                    muteSeconds: update.muteSeconds ?? existing?.muteSeconds,
                });
                dependencies.cancelGroup(groupId);
                dependencies.logger.info(
                    `Updated keyword bomb config for group ${maskGroupId(groupId)} (${config.keywords.length} keywords).`
                );
                return c.json(config);
            } catch (error) {
                if (error instanceof KeywordBombConfigError) {
                    return badRequest(c, error.message);
                }
                throw error;
            }
        }
    );

    api.delete(BASE_PATH, authenticate, requireGroupAdmin, async (c) => {
        const groupId = c.req.param("groupId");
        const removed = await dependencies.store.remove(groupId);
        dependencies.cancelGroup(groupId);
        if (removed) {
            dependencies.logger.info(
                `Removed keyword bomb config for group ${maskGroupId(groupId)}.`
            );
        }
        return c.body(null, 204);
    });

    dependencies.logger.info(
        `Keyword bomb API registered at /api${BASE_PATH}.`
    );
}
