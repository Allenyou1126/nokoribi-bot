import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

const CONFIG_FILE = "nokoribi.config.json";
const ENV_TEMPLATE_PATTERN = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/gu;

const ConfigSchema = z.object({
    logLevel: z
        .enum(["error", "warn", "info", "debug"])
        .describe("Minimum log level print to console")
        .default("info"),
    server: z
        .object({
            listen: z
                .union([z.ipv4(), z.ipv6()])
                .describe("Address to listen on.")
                .default("0.0.0.0"),
            port: z.coerce
                .number()
                .int()
                .min(1)
                .max(65535)
                .describe("Port to listen on")
                .default(15156),
        })
        .prefault({}),
    database: z
        .object({
            file: z
                .string()
                .min(1)
                .describe(
                    "SQLite database file. Relative paths resolve against the config file directory"
                )
                .default("./data/nokoribi.db"),
        })
        .prefault({}),
    qq: z.object({
        appId: z.string().describe("QQ Bot App ID"),
        appSecret: z.string().describe("QQ Bot App Secret"),
    }),
    plugins: z
        .record(z.string(), z.unknown())
        .describe("Plugin config")
        .prefault({}),
    oidc: z.object({
        jwtSecret: z
            .string()
            .min(32)
            .describe("The secret key used for signing the session JWT")
            .default(() => randomBytes(32).toString()),
        refreshInterval: z.coerce
            .number()
            .int()
            .positive()
            .describe(
                "The interval (in seconds) at which the session should be implicitly refreshed"
            )
            .default(15 * 60),
        expireInterval: z.coerce
            .number()
            .int()
            .positive()
            .describe(
                "The interval (in seconds) after which the session should be considered expired"
            )
            .default(24 * 60 * 60),
        issuer: z
            .httpUrl({ normalize: true })
            .describe("The issuer URL of the OIDC discovery"),
        clientId: z
            .string()
            .describe("The OAuth 2.0 client ID assigned to your application"),
        clientSecret: z
            .string()
            .describe(
                "The OAuth 2.0 client secret assigned to your application"
            ),
        callbackUrl: z
            .union([
                z.string().min(1).startsWith("/"),
                z.httpUrl({ normalize: true }),
            ])
            .describe(
                "The URL to which the OIDC provider should redirect the user after authentication"
            )
            .default("/api/auth/callback"),
        scopes: z
            .array(z.string().min(1))
            .describe(
                "The scopes that should be used for the OIDC authentication"
            )
            .default([]),
        roleClaim: z
            .string()
            .min(1)
            .describe("The claim name in which present roles in flat array")
            .default("roles"),
        requiredRole: z
            .string()
            .min(1)
            .describe(
                "The role required for all auth-required api routes. Leave undefined to disable"
            )
            .optional(),
    }),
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
        return value.map((item) => interpolateEnv(item));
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
    const loaded = await findConfigFile(process.cwd());
    const text = loaded?.text ?? "{}";
    configFile = loaded?.filePath;

    const result = ConfigSchema.safeParse(interpolateEnv(JSON.parse(text)));
    if (!result.success) {
        throw new Error(`Invalid config:\n${z.prettifyError(result.error)}`);
    }

    return result.data;
}

/** 从工作目录向上查找配置文件，便于在 Monorepo 子包内直接启动。 */
async function findConfigFile(
    startDir: string
): Promise<{ text: string; filePath: string } | undefined> {
    let dir = startDir;

    while (true) {
        const filePath = path.join(dir, CONFIG_FILE);
        try {
            // oxlint-disable-next-line no-await-in-loop -- 需要逐级向上串行探测配置文件
            return { text: await readFile(filePath, "utf8"), filePath };
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                throw error;
            }
        }

        const parent = path.dirname(dir);
        if (parent === dir) {
            return undefined;
        }
        dir = parent;
    }
}

let configInstance: AppConfig | undefined;
let configFile: string | undefined;

export function getConfig(): AppConfig {
    if (configInstance === undefined) {
        console.error("Config not initialized!");
        process.exit(1);
    }
    return configInstance;
}

/** 实际读取到的配置文件路径；使用默认值时返回 undefined。 */
export function getConfigFile(): string | undefined {
    return configFile;
}

/** 配置文件所在目录；没有配置文件时退回当前工作目录。 */
export function getConfigDir(): string {
    return configFile === undefined ? process.cwd() : path.dirname(configFile);
}

/** 获取进程内缓存的配置；加载失败时打印错误并退出。 */
export async function initConfig() {
    configInstance = await loadConfig().catch((error: unknown) => {
        console.error("Load config failed.");
        if (error instanceof Error) {
            console.log(`${error.name}: ${error.message}`);
        }
        process.exit(1);
    });
}
