import { Hono } from "hono";
import type { Context } from "hono";
import type { Logger } from "log4js";
import { z } from "zod";

import {
    GroupPermission,
    requireGroupPermission,
    tokenAuth,
} from "@/libs/auth";
import { badRequest, notFound } from "@/libs/auth/responses";
import { maskOpenId } from "@/libs/auth/tokens";

import type { KeywordBombEnforcer } from "./enforcer";
import { KeywordBombConfigError } from "./errors";
import type { KeywordBombStore } from "./store";
import { KEYWORD_BOMB_LIMITS } from "./types";
import type { KeywordBombConfig } from "./types";

const API_PREFIX = "/keyword-bomb/:groupId";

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

type ConfigUpdate = z.infer<typeof ConfigUpdateSchema>;

export type KeywordBombApiDependencies = {
    readonly store: KeywordBombStore;
    readonly enforcer: KeywordBombEnforcer;
    readonly logger: Logger;
};

function requireGroupId(c: Context): string | Response {
    const groupId = c.req.param("groupId")?.trim();
    return groupId === undefined || groupId === ""
        ? badRequest(c, "Missing groupId.")
        : groupId;
}

async function readUpdate(c: Context): Promise<ConfigUpdate | Response> {
    let body: unknown;
    try {
        body = await c.req.json();
    } catch {
        return badRequest(c, "Invalid JSON body.");
    }

    const result = ConfigUpdateSchema.safeParse(body);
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
}

async function getConfig(
    c: Context,
    store: KeywordBombStore
): Promise<Response> {
    const groupId = requireGroupId(c);
    if (groupId instanceof Response) {
        return groupId;
    }

    const config = await store.get(groupId);
    if (config === undefined) {
        return notFound(c, "Keyword bomb config not found.");
    }
    return c.json(serializeResponse(config));
}

async function updateConfig(
    c: Context,
    dependencies: KeywordBombApiDependencies
): Promise<Response> {
    const groupId = requireGroupId(c);
    if (groupId instanceof Response) {
        return groupId;
    }

    const update = await readUpdate(c);
    if (update instanceof Response) {
        return update;
    }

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
        dependencies.enforcer.cancelGroup(groupId);
        dependencies.logger.info(
            `Updated keyword bomb config for group ${maskOpenId(groupId)} (${config.keywords.length} keywords).`
        );
        return c.json(serializeResponse(config));
    } catch (error) {
        if (error instanceof KeywordBombConfigError) {
            return badRequest(c, error.message);
        }
        throw error;
    }
}

async function deleteConfig(
    c: Context,
    dependencies: KeywordBombApiDependencies
): Promise<Response> {
    const groupId = requireGroupId(c);
    if (groupId instanceof Response) {
        return groupId;
    }

    const removed = await dependencies.store.remove(groupId);
    dependencies.enforcer.cancelGroup(groupId);
    if (removed) {
        dependencies.logger.info(
            `Removed keyword bomb config for group ${maskOpenId(groupId)}.`
        );
    }
    return c.body(null, 204);
}

function serializeResponse(config: KeywordBombConfig): KeywordBombConfig {
    return {
        groupId: config.groupId,
        keywords: [...config.keywords],
        delayMinSeconds: config.delayMinSeconds,
        delayMaxSeconds: config.delayMaxSeconds,
        muteSeconds: config.muteSeconds,
        createdAt: config.createdAt,
        updatedAt: config.updatedAt,
    };
}

/** 注册 `/api/keyword-bomb/:groupId` 下的群级配置 API。 */
export function registerKeywordBombRoutes(
    api: Hono,
    dependencies: KeywordBombApiDependencies
): void {
    const router = new Hono();

    router.use(
        "*",
        tokenAuth(),
        requireGroupPermission({
            source: { kind: "path", name: "groupId" },
            min: GroupPermission.Admin,
        })
    );

    router.get("/", (c) => getConfig(c, dependencies.store));
    router.put("/", (c) => updateConfig(c, dependencies));
    router.delete("/", (c) => deleteConfig(c, dependencies));

    api.route(API_PREFIX, router);
    dependencies.logger.info(
        `Keyword bomb API registered at /api${API_PREFIX}.`
    );
}
