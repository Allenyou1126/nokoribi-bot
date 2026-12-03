import { definePlugin } from "@/libs/plugin";

import { registerKeywordBombRoutes } from "./api";
import { KeywordBombEnforcer } from "./enforcer";
import { KeywordBombStore, registerKeywordBombSchema } from "./store";

export default definePlugin({
    id: "keyword-bomb",
    setup({ api, bot, db, logger }) {
        registerKeywordBombSchema(db.schemas);
        const store = new KeywordBombStore(db.db);
        const enforcer = new KeywordBombEnforcer({ bot, store, logger });
        registerKeywordBombRoutes(api, {
            store,
            cancelGroup: (groupId) => {
                enforcer.cancelGroup(groupId);
            },
            logger,
        });

        bot.on("message.group", (event) => {
            void enforcer.handle(event);
        });
        logger.info("Keyword bomb listener attached.");
    },
});
