/* oxlint-disable no-await-in-loop, max-statements -- 后台回填按词库串行处理，避免同一 bank 并发写入 */

import type { Logger } from "log4js";

import { GuessWordNotFoundError } from "./errors";
import type { GuessWordStore } from "./store";

/** 与 scorer-worker 的模型保持一致；更换模型时使用新的 key 重新向量化。 */
export const GUESS_WORD_VECTOR_MODEL_KEY = "bge-small-zh-v1.5-int8";

const EMBED_CHUNK_SIZE = 200;

export type GuessWordVectorEmbedder = {
    readonly embedWords: (
        words: readonly string[]
    ) => Promise<Float32Array[]>;
};

export type GuessWordBankVectorizerOptions = {
    readonly store: GuessWordStore;
    readonly scorer: GuessWordVectorEmbedder;
    readonly modelKey?: string;
    readonly logger?: Logger;
};

/**
 * 后台为词库补齐预计算向量。
 *
 * 同一时刻只处理一个 bank，避免同一词库被并发写入；bank 在计算期间发生变化时
 * 丢弃本次结果并重新排队。失败只记录日志，等待下次启动或 bank 变更时重试。
 */
export class GuessWordBankVectorizer {
    readonly #store: GuessWordStore;
    readonly #scorer: GuessWordVectorEmbedder;
    readonly #modelKey: string;
    readonly #logger: Logger | undefined;
    readonly #pending = new Set<string>();
    #draining = false;
    #idleWaiters: (() => void)[] = [];

    constructor(options: GuessWordBankVectorizerOptions) {
        this.#store = options.store;
        this.#scorer = options.scorer;
        this.#modelKey = options.modelKey ?? GUESS_WORD_VECTOR_MODEL_KEY;
        this.#logger = options.logger;
    }

    /** 启动时回填所有词库；只负责入队，不等待完成。 */
    async initialize(): Promise<void> {
        try {
            const banks = await this.#store.listBanks();
            for (const bank of banks) {
                this.enqueue(bank.id);
            }
        } catch (error) {
            this.#logError("Failed to list banks for vectorization.", error);
        }
    }

    /** 词库创建/更新/导入后入队；同一 bank 的重复请求会合并。 */
    enqueue(bankId: string): void {
        const id = bankId.trim();
        if (id === "") {
            return;
        }
        this.#pending.add(id);
        void this.#drain();
    }

    /** 等待当前及已排队任务全部完成；主要用于冒烟测试。 */
    async whenIdle(): Promise<void> {
        if (!this.#draining && this.#pending.size === 0) {
            return;
        }
        await new Promise<void>((resolve) => {
            this.#idleWaiters.push(resolve);
        });
    }

    async #drain(): Promise<void> {
        if (this.#draining) {
            return;
        }
        this.#draining = true;
        try {
            while (this.#pending.size > 0) {
                const next = this.#pending.values().next().value;
                if (next === undefined) {
                    break;
                }
                this.#pending.delete(next);
                await this.#vectorizeBank(next);
            }
        } finally {
            this.#draining = false;
            if (this.#pending.size === 0) {
                const waiters = this.#idleWaiters;
                this.#idleWaiters = [];
                for (const resolve of waiters) {
                    resolve();
                }
            } else {
                void this.#drain();
            }
        }
    }

    async #vectorizeBank(bankId: string): Promise<void> {
        try {
            const bank = await this.#store.getBank(bankId);
            const existing = await this.#store.listBankWordVectors(
                bankId,
                this.#modelKey
            );
            const missing = bank.words.filter(
                (word) => !existing.has(word)
            );
            if (missing.length === 0) {
                return;
            }

            const computed = new Map<string, Float32Array>();
            for (
                let offset = 0;
                offset < missing.length;
                offset += EMBED_CHUNK_SIZE
            ) {
                const chunk = missing.slice(
                    offset,
                    offset + EMBED_CHUNK_SIZE
                );
                const vectors = await this.#scorer.embedWords(chunk);
                if (vectors.length !== chunk.length) {
                    throw new Error(
                        "Embedder returned an unexpected vector count."
                    );
                }
                for (let index = 0; index < chunk.length; index += 1) {
                    computed.set(chunk[index], vectors[index]);
                }
            }

            const latest = await this.#store.getBank(bankId);
            const latestWords = new Set(latest.words);
            const wordsChanged =
                latest.words.length !== bank.words.length ||
                bank.words.some((word) => !latestWords.has(word));
            if (latest.updatedAt !== bank.updatedAt || wordsChanged) {
                this.enqueue(bankId);
                return;
            }
            await this.#store.insertBankWordVectors(
                bankId,
                this.#modelKey,
                computed
            );
        } catch (error) {
            if (error instanceof GuessWordNotFoundError) {
                return;
            }
            this.#logError(
                `Failed to vectorize guess-word bank "${bankId}".`,
                error
            );
        }
    }

    #logError(message: string, error: unknown): void {
        this.#logger?.error(
            message,
            error instanceof Error ? error.message : String(error)
        );
    }
}
