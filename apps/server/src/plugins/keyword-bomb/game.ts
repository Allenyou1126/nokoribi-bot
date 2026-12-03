import type { KeywordBombStore } from "./store";
import type { KeywordBombConfig } from "./types";

/** 猜错答案时的固定禁言时长。 */
export const WRONG_GUESS_MUTE_SECONDS = 60;

export type StartGameResult =
    | {
          readonly status: "ready";
          readonly config: KeywordBombConfig;
      }
    | {
          readonly status: "already-running";
      }
    | {
          readonly status: "not-configured";
      };

export type AnswerGameInput = {
    readonly groupId: string;
    readonly memberOpenid: string;
    readonly guess: string;
    readonly isManager: boolean;
};

export type AnswerGameResult =
    | {
          readonly status: "correct";
          readonly keyword: string;
      }
    | {
          readonly status: "wrong";
          readonly muted: true;
      }
    | {
          readonly status: "wrong";
          readonly muted: false;
          readonly error: string;
      }
    | {
          readonly status: "manager-wrong";
      }
    | {
          readonly status: "empty-guess";
      }
    | {
          readonly status: "not-configured";
      };

export type KeywordBombGameOptions = {
    readonly store: KeywordBombStore;
    readonly cancelGroup: (groupId: string) => void;
    readonly muteMember: (
        groupId: string,
        memberOpenid: string,
        seconds: number
    ) => Promise<void>;
};

function normalizeGuess(guess: string): string {
    return guess.trim().toLowerCase();
}

function findKeyword(
    keywords: readonly string[],
    guess: string
): string | undefined {
    return keywords.find(
        (candidate) => candidate.trim().toLowerCase() === guess
    );
}

/** 猜词游戏的纯逻辑；消息发送由 commands.ts 负责。 */
export class KeywordBombGame {
    readonly #store: KeywordBombStore;
    readonly #cancelGroup: (groupId: string) => void;
    readonly #muteMember: KeywordBombGameOptions["muteMember"];
    readonly #announced = new Set<string>();

    constructor(options: KeywordBombGameOptions) {
        this.#store = options.store;
        this.#cancelGroup = options.cancelGroup;
        this.#muteMember = options.muteMember;
    }

    async start(groupId: string): Promise<StartGameResult> {
        const config = await this.#getActiveConfig(groupId);
        if (config === undefined) {
            return { status: "not-configured" };
        }
        if (this.#announced.has(groupId)) {
            return { status: "already-running" };
        }
        this.#announced.add(groupId);
        return { status: "ready", config };
    }

    async answer(input: AnswerGameInput): Promise<AnswerGameResult> {
        const config = await this.#getActiveConfig(input.groupId);
        if (config === undefined) {
            return { status: "not-configured" };
        }

        const guess = normalizeGuess(input.guess);
        if (guess === "") {
            return { status: "empty-guess" };
        }

        const keyword = findKeyword(config.keywords, guess);
        if (keyword !== undefined) {
            return this.#handleCorrect(input.groupId, keyword);
        }

        if (input.isManager) {
            return { status: "manager-wrong" };
        }

        return this.#muteWrongGuess(input);
    }

    /** API PUT/DELETE 或发送失败时清理公告标记。 */
    resetAnnouncement(groupId: string): void {
        this.#announced.delete(groupId);
    }

    async #getActiveConfig(
        groupId: string
    ): Promise<KeywordBombConfig | undefined> {
        const config = await this.#store.get(groupId);
        if (config === undefined || config.keywords.length === 0) {
            this.#announced.delete(groupId);
            return undefined;
        }
        return config;
    }

    async #handleCorrect(
        groupId: string,
        keyword: string
    ): Promise<AnswerGameResult> {
        await this.#store.remove(groupId);
        this.#announced.delete(groupId);
        this.#cancelGroup(groupId);
        return { status: "correct", keyword };
    }

    async #muteWrongGuess(input: AnswerGameInput): Promise<AnswerGameResult> {
        try {
            await this.#muteMember(
                input.groupId,
                input.memberOpenid,
                WRONG_GUESS_MUTE_SECONDS
            );
            return { status: "wrong", muted: true };
        } catch (error) {
            return {
                status: "wrong",
                muted: false,
                error:
                    error instanceof Error ? error.message : String(error),
            };
        }
    }
}
