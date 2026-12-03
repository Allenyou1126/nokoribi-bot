import { definePlugin } from "@/libs/plugin";

import { KeywordMuteEnforcer } from "./enforcer";
import { KeywordMuteStore, registerKeywordMuteSchema } from "./store";

export default definePlugin({
    id: "keyword-mute",
    setup({ bot, db, logger }) {
        registerKeywordMuteSchema(db.schemas);
        const store = new KeywordMuteStore(db.db);
        const enforcer = new KeywordMuteEnforcer({ bot, store, logger });

        bot.on("message.group", (event) => {
            void enforcer.handle(event);
        });
        logger.info("Keyword mute listener attached.");
    },
});
