/* oxlint-disable import/max-dependencies -- 插件装配集中依赖各模块 */
import { getConfig } from "@/libs/config";
import { definePlugin } from "@/libs/plugin";

import { registerGuessWordApi } from "./api";
import { GuessWordBankVectorizer } from "./bank-vectorizer";
import { registerGuessWordCommands } from "./commands";
import { parseGuessWordConfig } from "./config";
import { GuessWordGame } from "./game";
import { GuessWordHintScheduler } from "./hint-scheduler";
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
        const hintRef: {
            current?: GuessWordHintScheduler;
        } = {};
        const game = new GuessWordGame({
            store,
            scorer,
            logger,
            thresholds: settings,
            topK: settings.topK,
            onTopKFull: (groupId, roundId) => {
                hintRef.current?.onTopKFull(groupId, roundId);
            },
            onTop1Updated: (groupId, roundId) => {
                hintRef.current?.onTop1Updated(groupId, roundId);
            },
            onRoundDiscarded: (groupId, roundId) => {
                hintRef.current?.onRoundDiscarded(groupId, roundId);
            },
        });
        const hints = new GuessWordHintScheduler({
            bot,
            game,
            logger,
            intervalMinutes: settings.hintIntervalMinutes,
            attemptsRequired: settings.hintGuessAttempts,
        });
        hintRef.current = hints;

        registerGuessWordCommands({ cmd, game, hints, logger });
        attachGuessWordListener({ bot, cmd, game, hints, logger });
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
