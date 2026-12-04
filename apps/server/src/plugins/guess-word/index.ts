import { definePlugin } from "@/libs/plugin";

import { registerGuessWordSchema } from "./store";

export default definePlugin({
    id: "guess-word",
    setup({ db, logger }) {
        registerGuessWordSchema(db.schemas);
        logger.info("Guess word schema registered.");
    },
});
