import fs from "node:fs";
import path from "node:path";

import z from "zod";

const ConfigSchema = z.object({
    milky: z.object({
        baseUrl: z.url().describe("Milky Protocol Endpoint URL"),
        accessToken: z
            .string()
            .describe("Milky Protocol Access Token")
            .optional(),
    }),
    superuser: z.array(z.number()).describe("Superuser UINs").default([]),
    furcpcId: z.array(z.number()).describe("FurCPC Group IDs").default([]),
    xcpcGroupManager: z
        .object({
            groupIds: z
                .array(z.number())
                .describe("要监听的群号列表")
                .default([]),
            qqLevelThreshold: z
                .number()
                .int()
                .min(0)
                .describe("QQ 等级阈值，申请人 QQ 等级需大于等于该值")
                .default(16),
            answerKeywords: z
                .array(z.string())
                .describe(
                    "加群问题答案中需匹配的关键字，匹配任意一个即可（不区分大小写）"
                )
                .default([]),
        })
        .describe("XCPCGroupManager 插件配置")
        .default({
            groupIds: [],
            qqLevelThreshold: 16,
            answerKeywords: [],
        }),
    storagePath: z.string().describe("Data storage path").default("./data/"),
    dbPath: z
        .string()
        .describe("Database storage path")
        .default("./data/nokoribi.db"),
    logLevel: z
        .enum(["error", "warn", "info", "debug"])
        .describe("Minimum log level print to console")
        .default("info"),
});

const configJson = JSON.parse(
    await fs.promises.readFile(
        path.join(process.cwd(), "nokoribi.config.json"),
        "utf-8"
    )
);
const config = ConfigSchema.parse(configJson);

export default config;
