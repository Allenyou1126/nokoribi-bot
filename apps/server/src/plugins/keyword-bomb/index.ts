import { definePlugin } from "@/libs/plugin";

import { registerKeywordBombRoutes } from "./api";
import { registerKeywordBombCommands } from "./commands";
import { KeywordBombDirectory } from "./directory";
import { KeywordBombEnforcer } from "./enforcer";
import { KeywordBombGame } from "./game";
import { KeywordBombStore, registerKeywordBombSchema } from "./store";

export default definePlugin({
    id: "keyword-bomb",
    setup({ api, bot, cmd, db, logger }) {
        registerKeywordBombSchema(db.schemas);
        const store = new KeywordBombStore(db.db);
        const directory = new KeywordBombDirectory({ bot, db: db.db, logger });
        const enforcer = new KeywordBombEnforcer({ bot, store, logger });
        const game = new KeywordBombGame({
            store,
            cancelGroup: (groupId) => {
                enforcer.cancelGroup(groupId);
            },
            muteMember: (groupId, memberOpenid, seconds) => {
                const expireAt = new Date(
                    Date.now() + seconds * 1000
                ).toISOString();
                return bot.setGroupMemberMute(groupId, [
                    {
                        op: "add",
                        member_openid: memberOpenid,
                        mute_expire_at: expireAt,
                    },
                ]);
            },
        });
        registerKeywordBombRoutes(api, {
            store,
            directory,
            cancelGroup: (groupId) => {
                enforcer.cancelGroup(groupId);
            },
            resetAnnouncement: (groupId) => {
                game.resetAnnouncement(groupId);
            },
            logger,
        });
        registerKeywordBombCommands({ cmd, game, logger });

        bot.on("message.group", (event) => {
            void directory.observe(event.group_id);
            void enforcer.handle(event);
        });
        logger.info("Keyword bomb listener and commands attached.");
    },
});
