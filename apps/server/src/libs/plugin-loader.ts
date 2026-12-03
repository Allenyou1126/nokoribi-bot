import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { api } from "@/routes/api";

import { getLogger } from "./logger";
import type {
    PluginContext,
    PluginDefinition,
    PluginDependencies,
} from "./plugin";

const PLUGINS_DIR = fileURLToPath(new URL("../plugins", import.meta.url));
const ENTRY_CANDIDATES = ["index.ts", "index.mjs", "index.js"] as const;
const IGNORED_DIRECTORY_PATTERN = /^[._]/u;

/** 已发现并完成结构校验的插件。 */
export type LoadedPlugin = {
    readonly id: string;
    readonly entry: string;
    readonly definition: PluginDefinition;
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function isMissingFileError(error: unknown): boolean {
    return isRecord(error) && error.code === "ENOENT";
}

function readDefaultExport(namespace: unknown): unknown {
    if (!isRecord(namespace)) {
        return undefined;
    }
    return namespace.default;
}

function isPluginDefinition(value: unknown): value is PluginDefinition {
    if (!isRecord(value)) {
        return false;
    }
    if (typeof value.id !== "string" || value.id.trim() === "") {
        return false;
    }
    return typeof value.setup === "function";
}

async function readPluginEntries(): Promise<Dirent[]> {
    try {
        return await readdir(PLUGINS_DIR, { withFileTypes: true });
    } catch (error) {
        if (isMissingFileError(error)) {
            return [];
        }
        throw new Error(`Failed to read plugin directory "${PLUGINS_DIR}".`, {
            cause: error,
        });
    }
}

async function listPluginDirectories(): Promise<readonly string[]> {
    const entries = await readPluginEntries();

    return entries
        .filter(
            (entry) =>
                entry.isDirectory() &&
                !IGNORED_DIRECTORY_PATTERN.test(entry.name)
        )
        .toSorted((left, right) => left.name.localeCompare(right.name))
        .map((entry) => path.join(PLUGINS_DIR, entry.name));
}

async function resolveEntryFile(pluginDirectory: string): Promise<string> {
    const names = await readdir(pluginDirectory);
    const entryName = ENTRY_CANDIDATES.find((candidate) =>
        names.includes(candidate)
    );

    if (entryName === undefined) {
        throw new Error(
            `Plugin directory "${path.basename(pluginDirectory)}" is missing ${ENTRY_CANDIDATES.join(" / ")}.`
        );
    }

    return path.join(pluginDirectory, entryName);
}

async function importPlugin(entry: string): Promise<LoadedPlugin> {
    let namespace: unknown;
    try {
        namespace = await import(pathToFileURL(entry).href);
    } catch (error) {
        throw new Error(`Failed to import plugin module "${entry}".`, {
            cause: error,
        });
    }

    const definition = readDefaultExport(namespace);
    if (!isPluginDefinition(definition)) {
        throw new Error(
            `Plugin module "${entry}" must default-export definePlugin({ id, setup }).`
        );
    }

    return { id: definition.id, entry, definition };
}

function assertUniqueIds(plugins: readonly LoadedPlugin[]): void {
    const entries = new Map<string, string>();

    for (const plugin of plugins) {
        const existing = entries.get(plugin.id);
        if (existing !== undefined) {
            throw new Error(
                `Duplicate plugin id "${plugin.id}": "${existing}" and "${plugin.entry}".`
            );
        }
        entries.set(plugin.id, plugin.entry);
    }
}

/**
 * 扫描插件目录并导入所有插件模块。
 *
 * 目录不存在或为空时返回空数组；目录名以 `.` 或 `_` 开头时视为内部目录
 * 并跳过。插件按目录名升序导入，保证注册顺序与报错顺序可预测。
 */
export async function discoverPlugins(): Promise<readonly LoadedPlugin[]> {
    const directories = await listPluginDirectories();
    const entryFiles = await Promise.all(
        directories.map((directory) => resolveEntryFile(directory))
    );

    const plugins: LoadedPlugin[] = [];
    for (const entry of entryFiles) {
        // oxlint-disable-next-line no-await-in-loop -- 按目录顺序逐个导入，保证模块副作用与报错顺序稳定
        plugins.push(await importPlugin(entry));
    }

    assertUniqueIds(plugins);
    getLogger("plugin-loader").debug(
        `Discovered ${plugins.length} plugin(s) from ${PLUGINS_DIR}.`
    );
    return plugins;
}

function createPluginContext(
    definition: PluginDefinition,
    deps: PluginDependencies
): PluginContext {
    return {
        api,
        bot: deps.bot,
        cmd: deps.cmd,
        db: deps.db,
        logger: getLogger(`plugin:${definition.id}`),
    };
}

async function initializePlugin(
    plugin: LoadedPlugin,
    deps: PluginDependencies
): Promise<void> {
    try {
        await plugin.definition.setup(
            createPluginContext(plugin.definition, deps)
        );
    } catch (error) {
        throw new Error(`Initialize plugin "${plugin.id}" failed.`, {
            cause: error,
        });
    }
}

/**
 * 发现并初始化全部插件。
 *
 * 初始化按目录名顺序串行执行：命令注册表按注册顺序匹配，串行可以避免
 * 异步 `setup` 造成的触发顺序不确定。
 */
export async function loadPlugins(
    deps: PluginDependencies
): Promise<readonly LoadedPlugin[]> {
    const plugins = await discoverPlugins();

    for (const plugin of plugins) {
        // oxlint-disable-next-line no-await-in-loop -- 插件按目录顺序串行初始化，保证命令注册顺序确定
        await initializePlugin(plugin, deps);
    }

    return plugins;
}
