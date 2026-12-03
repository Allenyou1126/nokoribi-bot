import { definePlugin } from "@/libs/plugin";

import { registerKeywordBombRoutes } from "./api";
import { KeywordBombDirectory } from "./directory";
import { KeywordBombEnforcer } from "./enforcer";
import { KeywordBombStore, registerKeywordBombSchema } from "./store";

export default definePlugin({
    id: "keyword-bomb",
    setup({ api, bot, db, logger }) {
        registerKeywordBombSchema(db.schemas);
        const store = new KeywordBombStore(db.db);
        const directory = new KeywordBombDirectory({ bot, db: db.db, logger });
        const enforcer = new KeywordBombEnforcer({ bot, store, logger });
        registerKeywordBombRoutes(api, {
            store,
            directory,
            cancelGroup: (groupId) => {
                enforcer.cancelGroup(groupId);
            },
            logger,
        });

        bot.on("message.group", (event) => {
            void directory.observe(event.group_id);
            void enforcer.handle(event);
        });
        logger.info("Keyword bomb listener attached.");
    },
});
