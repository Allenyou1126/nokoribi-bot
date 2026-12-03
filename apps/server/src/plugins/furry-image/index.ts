import type { CommandSession } from "@/libs/command";
import { param } from "@/libs/command";
import { getConfigDir } from "@/libs/config";
import { definePlugin } from "@/libs/plugin";

import { registerFurryImageRoutes } from "./api";
import { FurryImageAdminService } from "./management";
import { FurryImageSender } from "./sender";
import {
    FurryImageStore,
    registerFurryImageSchema,
    resolveImageRoot,
} from "./store";

const COMMAND_RANDOM = "来只毛";
const COMMAND_BY_NAME = "来只";
const BY_NAME_PATTERN = /^来只\s*(?<name>.+)$/u;
const EMPTY_MESSAGE = "还没有任何可用的毛毛图片";

type ReplyDependencies = {
    readonly store: FurryImageStore;
    readonly sender: FurryImageSender;
};

async function replyRandomImage(
    session: CommandSession,
    name: string | undefined,
    dependencies: ReplyDependencies
): Promise<void> {
    const result = await dependencies.store.findRandomImage(name);

    switch (result.status) {
        case "empty": {
            await session.reply(EMPTY_MESSAGE);
            break;
        }
        case "not-found": {
            await session.reply(`未找到毛毛「${result.name}」`);
            break;
        }
        case "no-image": {
            await session.reply(
                `毛毛「${result.furry.name}」暂时没有可用的图片`
            );
            break;
        }
        case "ok": {
            await dependencies.sender.send(session, result.furry, result.image);
            break;
        }
        default: {
            break;
        }
    }
}

export default definePlugin({
    id: "furry-image",
    async setup({ api, bot, cmd, db, logger }) {
        const imageRoot = resolveImageRoot(getConfigDir());
        registerFurryImageSchema(db.schemas);
        const store = new FurryImageStore(db.db, imageRoot);
        await store.ensureImageRoot();
        logger.info(`Furry image directory: ${imageRoot}`);
        const dependencies: ReplyDependencies = {
            store,
            sender: new FurryImageSender(bot, logger),
        };
        registerFurryImageRoutes(api, {
            service: new FurryImageAdminService(db.db, store, logger),
            logger,
        });

        // 精确命令必须先于正则注册，否则 /来只毛 会被“来只”正则捕获为名称“毛”。
        cmd.command(COMMAND_RANDOM)
            .describe("来只毛 —— 随机发送一张毛毛图片")
            .arg(
                "name",
                param.greedy().describe("毛毛的名称或别名，留空则随机")
            )
            .execute(async (session, { name }) => {
                await replyRandomImage(session, name, dependencies);
            });

        cmd.command(COMMAND_BY_NAME, BY_NAME_PATTERN)
            .describe("来只<名称> —— 按名称或别名随机发送一张毛毛图片")
            .arg("name", param.greedy().describe("毛毛的名称或别名"))
            .execute(async (session, { name }) => {
                await replyRandomImage(session, name, dependencies);
            });
    },
});
