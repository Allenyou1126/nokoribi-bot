import { readFile } from "node:fs/promises";
import path from "node:path";

import z from "zod";

const CONFIG_FILE = "nokoribi.config.json";
const ENV_TEMPLATE_PATTERN = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

const ConfigSchema = z.object({
    logLevel: z
        .enum(["error", "warn", "info", "debug"])
        .describe("Minimum log level print to console")
        .default("info"),
});

export type AppConfig = z.infer<typeof ConfigSchema>;
export type LogLevel = AppConfig["logLevel"];

/** 把配置中的 `${VAR}` / `${VAR:-default}` 替换为环境变量值。 */
function interpolateEnv(value: unknown): unknown {
    if (typeof value === "string") {
        return value.replace(
            ENV_TEMPLATE_PATTERN,
            (_match: string, name: string, fallback: string | undefined) => {
                const raw = process.env[name];

                if (fallback !== undefined) {
                    return raw === undefined || raw === "" ? fallback : raw;
                }
                if (raw === undefined) {
                    throw new Error(`Missing environment variable "${name}"`);
                }

                return raw;
            }
        );
    }
    if (Array.isArray(value)) {
        return value.map(interpolateEnv);
    }
    if (typeof value === "object" && value !== null) {
        return Object.fromEntries(
            Object.entries(value).map(([key, item]) => [
                key,
                interpolateEnv(item),
            ])
        );
    }

    return value;
}

async function loadConfig(): Promise<AppConfig> {
    const filePath = path.join(process.cwd(), CONFIG_FILE);
    const text = await readFile(filePath, "utf8").catch(
        (error: NodeJS.ErrnoException) => {
            if (error.code === "ENOENT") {
                return "{}";
            }
            throw error;
        }
    );

    const result = ConfigSchema.safeParse(interpolateEnv(JSON.parse(text)));
    if (!result.success) {
        throw new Error(`Invalid config:\n${z.prettifyError(result.error)}`);
    }

    return result.data;
}

let configPromise: Promise<AppConfig> | undefined;

/** 获取进程内缓存的配置；加载失败时打印错误并退出。 */
export function getConfig(): Promise<AppConfig> {
    configPromise ??= loadConfig().catch((error: unknown) => {
        console.error("Load config failed.");
        if (error instanceof Error) {
            console.log(`${error.name}: ${error.message}`);
        }
        process.exit(1);
    });

    return configPromise;
}
