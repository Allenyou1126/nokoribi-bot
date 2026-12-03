import type { Hono } from "hono";
import type { Logger } from "log4js";
import type { Bot } from "qq-official-bot";

import type { CommandRegistry } from "./command";
import type { Database } from "./database";

/** 插件初始化时可以使用的运行时上下文。 */
export type PluginContext = {
    api: Hono;
    bot: Bot;
    cmd: CommandRegistry;
    /** SQLite 服务；在 setup 中注册 schema，查询使用 `database.db`。 */
    db: Database;
    logger: Logger;
};

/** 插件初始化所需的共享依赖，由加载器注入。 */
export type PluginDependencies = {
    bot: Bot;
    cmd: CommandRegistry;
    db: Database;
};

/**
 * 插件定义。
 *
 * 每个插件模块必须默认导出 `definePlugin()` 的返回值；加载器会在启动时
 * 扫描 `src/plugins/<id>/index.ts` 并调用 `setup()`。
 */
export type PluginDefinition = {
    readonly id: string;
    readonly setup: (ctx: PluginContext) => void | Promise<void>;
};

/** 定义插件并校验最基本的元信息。 */
export function definePlugin(definition: PluginDefinition): PluginDefinition {
    if (definition.id.trim() === "") {
        throw new Error("Plugin id must not be empty.");
    }
    if (typeof definition.setup !== "function") {
        throw new TypeError(
            `Plugin "${definition.id}" is missing a setup function.`
        );
    }
    return definition;
}
