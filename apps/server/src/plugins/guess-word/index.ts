import { getConfig } from "@/libs/config";
import { definePlugin } from "@/libs/plugin";

import { registerGuessWordApi } from "./api";
import { GuessWordBankVectorizer } from "./bank-vectorizer";
import { registerGuessWordCommands } from "./commands";
import { parseGuessWordConfig } from "./config";
import { GuessWordGame } from "./game";
import { attachGuessWordListener } from "./listener";
import { GuessWordScorer } from "./scorer";
import { GuessWordStore, registerGuessWordSchema } from "./store";

export default definePlugin({
    id: "guess-word",
    setup({ api, bot, cmd, db, logger }) {
        const settings = parseGuessWordConfig(
            getConfig().plugins["guess-word"]
        );
        registerGuessWordSchema(db.schemas);
        const store = new GuessWordStore(db.db, {
            maxWordsPerBank: settings.maxWordsPerBank,
        });
        const scorer = new GuessWordScorer({ logger });
        const vectorizer = new GuessWordBankVectorizer({
            store,
            scorer,
            logger,
        });
        const game = new GuessWordGame({
            store,
            scorer,
            logger,
            thresholds: settings,
            topK: settings.topK,
        });

        registerGuessWordCommands({ cmd, game, logger });
        attachGuessWordListener({ bot, cmd, game, logger });
        registerGuessWordApi(api, {
            store,
            onBankChanged: (bankId) => vectorizer.enqueue(bankId),
        });

        void scorer.initialize().catch(() => {
            // 失败已在 scorer 内记录；线索降级，不阻塞其他插件。
        });
        void vectorizer.initialize();
        logger.info("Guess word commands and listener attached.");
    },
});
