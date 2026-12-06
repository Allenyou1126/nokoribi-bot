/* oxlint-disable max-lines, max-statements, max-classes-per-file, unicorn/require-post-message-target-origin -- 评分器客户端集中处理 worker 生命周期、消息与错误传播；Worker.postMessage 没有 targetOrigin */

import path from "node:path";
import { Worker } from "node:worker_threads";

import type { Logger } from "log4js";

import { getConfigDir } from "@/libs/config";

import type {
    ScorerWorkerRequest,
    ScorerWorkerResponse,
} from "./scorer-protocol";
import {
    DEFAULT_GUESS_WORD_THRESHOLDS,
    feedbackFor,
} from "./thresholds";

const MODEL_DIR_NAME = "bge-small-zh-v1.5";

export type GuessWordScorerState = "idle" | "loading" | "ready" | "failed";

export type GuessWordScorerOptions = {
    /** 覆盖模型目录；默认读 GUESS_WORD_MODEL_DIR，再回退到配置目录。 */
    readonly modelDir?: string;
    readonly logger?: Logger;
};

type PendingRequest = {
    readonly resolve: (
        value: Float32Array | number | readonly Float32Array[]
    ) => void;
    readonly reject: (error: Error) => void;
};

function resolveDefaultModelDir(): string {
    const fromEnv = process.env.GUESS_WORD_MODEL_DIR?.trim();
    if (fromEnv !== undefined && fromEnv !== "") {
        return fromEnv;
    }
    return path.join(getConfigDir(), "data", "models", MODEL_DIR_NAME);
}

function createWorkerUrl(): URL {
    const workerFile = import.meta.url.endsWith(".ts")
        ? "./scorer-worker.ts"
        : "./scorer-worker.mjs";
    return new URL(workerFile, import.meta.url);
}

/** 一轮的评分上下文：目标词向量与字数。 */
export class GuessWordRound {
    readonly word: string;
    readonly wordLength: number;

    readonly #scorer: GuessWordScorer;
    readonly #target: Float32Array;

    constructor(scorer: GuessWordScorer, word: string, target: Float32Array) {
        this.#scorer = scorer;
        this.word = word;
        this.wordLength = [...word].length;
        this.#target = target;
    }

    isCorrectGuess(text: string): boolean {
        return text.trim() === this.word;
    }

    score(text: string): Promise<number> {
        return this.#scorer.score(text, this.#target);
    }

    async feedback(text: string): Promise<string | null> {
        const score = await this.score(text);
        return feedbackFor(
            score,
            this.wordLength,
            DEFAULT_GUESS_WORD_THRESHOLDS
        );
    }
}

/**
 * BGE-small 中文整句评分器的主线程客户端。
 *
 * 模型下载、tokenizer 与 ONNX 推理都在 `scorer-worker` 线程中执行，
 * 避免同步原生 `session.run` 阻塞 Bot 的事件循环。
 */
export class GuessWordScorer {
    readonly #modelDir: string;
    readonly #logger: Logger | undefined;
    readonly #pending = new Map<number, PendingRequest>();
    #state: GuessWordScorerState = "idle";
    #initPromise: Promise<void> | undefined;
    #worker: Worker | undefined;
    #nextRequestId = 0;
    #disposed = false;

    constructor(options: GuessWordScorerOptions = {}) {
        this.#modelDir = options.modelDir ?? resolveDefaultModelDir();
        this.#logger = options.logger;
    }

    get state(): GuessWordScorerState {
        return this.#state;
    }

    get modelDir(): string {
        return this.#modelDir;
    }

    initialize(): Promise<void> {
        if (this.#initPromise !== undefined) {
            return this.#initPromise;
        }
        this.#state = "loading";
        const promise = this.#startWorker();
        this.#initPromise = promise;
        return promise;
    }

    async ensureReady(): Promise<void> {
        if (this.#state === "ready") {
            return;
        }
        if (this.#state === "failed") {
            throw new Error("Guess word scorer is not available.");
        }
        await this.initialize();
    }

    async newRound(word: string): Promise<GuessWordRound> {
        const trimmed = word.trim();
        if (trimmed === "") {
            throw new Error("Target word must not be empty.");
        }
        const target = await this.embed(trimmed);
        return new GuessWordRound(this, trimmed, target);
    }

    async score(text: string, target: Float32Array): Promise<number> {
        if (text.trim() === "") {
            return 0;
        }
        await this.ensureReady();
        const value = await this.#request({
            type: "score",
            text,
            target,
        });
        if (typeof value !== "number") {
            throw new TypeError(
                "Guess word scorer worker returned a non-number."
            );
        }
        return value;
    }

    async embed(text: string): Promise<Float32Array> {
        await this.ensureReady();
        const trimmed = text.trim();
        if (trimmed === "") {
            throw new Error("Cannot embed empty text.");
        }
        const value = await this.#request({
            type: "embed",
            text: trimmed,
        });
        if (!(value instanceof Float32Array)) {
            throw new TypeError("Guess word scorer worker returned no vector.");
        }
        return value;
    }

    async embedWords(words: readonly string[]): Promise<Float32Array[]> {
        await this.ensureReady();
        const trimmed = words.map((word) => word.trim());
        if (trimmed.some((word) => word === "")) {
            throw new Error("Cannot embed empty text.");
        }
        if (trimmed.length === 0) {
            return [];
        }
        const value = await this.#request({
            type: "embedWords",
            words: trimmed,
        });
        if (
            !Array.isArray(value) ||
            value.some((vector) => !(vector instanceof Float32Array))
        ) {
            throw new TypeError(
                "Guess word scorer worker returned invalid vectors."
            );
        }
        return value as Float32Array[];
    }

    /** 终止 worker；主要用于测试和关停。 */
    async dispose(): Promise<void> {
        this.#disposed = true;
        const worker = this.#worker;
        this.#worker = undefined;
        for (const pending of this.#pending.values()) {
            pending.reject(new Error("Guess word scorer was disposed."));
        }
        this.#pending.clear();
        this.#state = "idle";
        if (worker !== undefined) {
            await worker.terminate();
        }
    }

    async #startWorker(): Promise<void> {
        let worker: Worker;
        try {
            worker = new Worker(createWorkerUrl());
        } catch (error) {
            this.#state = "failed";
            this.#logger?.error(
                "Failed to start guess word scorer worker.",
                error instanceof Error ? error.message : String(error)
            );
            throw error;
        }
        this.#worker = worker;
        worker.unref();

        try {
            await new Promise<void>((resolve, reject) => {
                let settled = false;
                worker.on("message", (message: ScorerWorkerResponse) => {
                    if (!settled) {
                        if (message.type === "ready") {
                            settled = true;
                            resolve();
                            return;
                        }
                        if (message.type === "init-error") {
                            settled = true;
                            reject(new Error(message.message));
                            return;
                        }
                    }
                    this.#handleMessage(message);
                });
                worker.on("error", (error: Error) => {
                    if (!settled) {
                        settled = true;
                        reject(error);
                    }
                    this.#fail(error);
                });
                worker.on("exit", (code: number) => {
                    if (this.#disposed) {
                        return;
                    }
                    const error = new Error(
                        `Guess word scorer worker exited with code ${code}.`
                    );
                    if (!settled) {
                        settled = true;
                        reject(error);
                    }
                    this.#fail(error);
                });
                worker.postMessage({
                    type: "init",
                    modelDir: this.#modelDir,
                } satisfies ScorerWorkerRequest);
            });
        } catch (error) {
            if (this.#state !== "failed") {
                this.#state = "failed";
                this.#logger?.error(
                    "Failed to initialize guess word scorer worker.",
                    error instanceof Error ? error.message : String(error)
                );
            }
            await worker.terminate();
            throw error;
        }

        this.#state = "ready";
        this.#logger?.info("Guess word scorer worker ready.");
    }

    #handleMessage(message: ScorerWorkerResponse): void {
        if (message.type === "result") {
            const pending = this.#pending.get(message.id);
            if (pending !== undefined) {
                this.#pending.delete(message.id);
                pending.resolve(message.value);
            }
            return;
        }
        if (message.type === "failure") {
            const pending = this.#pending.get(message.id);
            if (pending !== undefined) {
                this.#pending.delete(message.id);
                pending.reject(new Error(message.message));
            }
        }
    }

    #fail(error: Error): void {
        if (this.#disposed || this.#state === "failed") {
            return;
        }
        this.#state = "failed";
        this.#logger?.error("Guess word scorer worker failed.", error.message);
        for (const pending of this.#pending.values()) {
            pending.reject(error);
        }
        this.#pending.clear();
        void this.#worker?.terminate();
    }

    #request(
        request:
            | { readonly type: "embed"; readonly text: string }
            | {
                  readonly type: "embedWords";
                  readonly words: readonly string[];
              }
            | {
                  readonly type: "score";
                  readonly text: string;
                  readonly target: Float32Array;
              }
    ): Promise<Float32Array | number | readonly Float32Array[]> {
        const worker = this.#worker;
        if (worker === undefined || this.#state !== "ready") {
            return Promise.reject(
                new Error("Guess word scorer is not available.")
            );
        }
        this.#nextRequestId += 1;
        const id = this.#nextRequestId;
        return new Promise<
            Float32Array | number | readonly Float32Array[]
        >((resolve, reject) => {
            this.#pending.set(id, { resolve, reject });
            try {
                worker.postMessage({
                    ...request,
                    id,
                } satisfies ScorerWorkerRequest);
            } catch (error) {
                this.#pending.delete(id);
                reject(
                    error instanceof Error ? error : new Error(String(error))
                );
            }
        });
    }
}

/** 与 Python demo 一致的三档提示；低于 40 返回 null。 */
export function guessWordFeedback(
    score: number,
    wordLength: number
): string | null {
    return feedbackFor(score, wordLength, DEFAULT_GUESS_WORD_THRESHOLDS);
}
