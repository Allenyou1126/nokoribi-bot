import { definePlugin } from "@/libs/plugin";

import { GuessWordScorer } from "./scorer";
import { registerGuessWordSchema } from "./store";

export default definePlugin({
    id: "guess-word",
    setup({ db, logger }) {
        registerGuessWordSchema(db.schemas);
        const scorer = new GuessWordScorer({ logger });
        void scorer.initialize().catch(() => {
            // 失败已在 scorer 内记录；线索降级，不阻塞其他插件。
        });
        logger.info("Guess word schema registered; scorer initializing.");
    },
});
