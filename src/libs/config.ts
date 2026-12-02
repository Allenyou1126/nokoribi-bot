import z from "zod";
import { loadConfig } from "zod-config";

const ConfigSchema = z.object({
    logLevel: z
        .enum(["error", "warn", "info", "debug"])
        .describe("Minimum log level print to console")
        .default("info"),
});

export type AppConfig = z.infer<typeof ConfigSchema>;
export type LogLevel = AppConfig["logLevel"];

let configPromise: Promise<AppConfig> | undefined;

export function getConfig(): Promise<AppConfig> {
    configPromise ??= loadConfig({
        schema: ConfigSchema,
    }).catch((error) => {
        configPromise = undefined;
        throw error;
    });

    return configPromise;
}
