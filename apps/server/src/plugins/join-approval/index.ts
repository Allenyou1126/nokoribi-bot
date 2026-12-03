import { definePlugin } from "@/libs/plugin";

import { registerJoinApprovalRoutes } from "./api";
import { JoinApprovalDirectory } from "./directory";
import { JoinApprovalProcessor } from "./processor";
import {
    JoinApprovalStore,
    registerJoinApprovalSchema,
} from "./store";

export default definePlugin({
    id: "join-approval",
    setup({ api, bot, db, logger }) {
        registerJoinApprovalSchema(db.schemas);
        const store = new JoinApprovalStore(db.db);
        const directory = new JoinApprovalDirectory({
            bot,
            db: db.db,
            logger,
        });
        const processor = new JoinApprovalProcessor({ bot, store, logger });
        registerJoinApprovalRoutes(api, { store, directory, logger });

        bot.on("message.group", (event) => {
            void directory.observe(event.group_id);
        });
        bot.on("notice.group.increase", (event) => {
            void directory.observe(event.group_id);
        });
        bot.on("notice.group.join_request", (event) => {
            void directory.observe(event.group_id);
            void processor.handle(event);
        });

        logger.info("Join approval listener attached.");
    },
});
