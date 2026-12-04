/* oxlint-disable max-lines, max-statements, max-classes-per-file, no-await-in-loop -- 评分器集中处理模型下载、分块推理与归一化，顺序下载/推理是刻意为之 */

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { Tokenizer } from "@huggingface/tokenizers";
import type { Logger } from "log4js";
import { InferenceSession, Tensor } from "onnxruntime-node";

import { getConfigDir } from "@/libs/config";

const MODEL_BASE_URL =
    "https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/main";
const MODEL_DIR_NAME = "bge-small-zh-v1.5";
const MODEL_FILES = [
    { name: "model_int8.onnx", path: "onnx/model_int8.onnx" },
    { name: "tokenizer.json", path: "tokenizer.json" },
    { name: "tokenizer_config.json", path: "tokenizer_config.json" },
] as const;
const CLS_TOKEN_ID = 101;
const SEP_TOKEN_ID = 102;
const MAX_CONTENT_TOKENS = 510;
const DOWNLOAD_TIMEOUT_MS = 180_000;

export type GuessWordScorerState = "idle" | "loading" | "ready" | "failed";

export type GuessWordScorerOptions = {
    /** 覆盖模型目录；默认读 GUESS_WORD_MODEL_DIR，再回退到配置目录。 */
    readonly modelDir?: string;
    readonly logger?: Logger;
};

function resolveDefaultModelDir(): string {
    const fromEnv = process.env.GUESS_WORD_MODEL_DIR?.trim();
    if (fromEnv !== undefined && fromEnv !== "") {
        return fromEnv;
    }
    return path.join(getConfigDir(), "data", "models", MODEL_DIR_NAME);
}

function normalize(vector: Float32Array): Float32Array {
    let sum = 0;
    for (const value of vector) {
        sum += value * value;
    }
    const length = Math.sqrt(sum) || 1;
    const normalized = new Float32Array(vector.length);
    for (let index = 0; index < vector.length; index += 1) {
        normalized[index] = vector[index] / length;
    }
    return normalized;
}

function feedbackFor(score: number, wordLength: number): string | null {
    if (score < 40) {
        return null;
    }
    const emoji = emojiFor(score);
    return `${emoji}${score.toFixed(1)}分${emoji}（答案是${wordLength}个字）`;
}

function emojiFor(score: number): string {
    if (score < 50) {
        return "👀";
    }
    if (score < 60) {
        return "💡";
    }
    return "🔥";
}

function inputValuesFor(name: string, chunk: number[]): number[] | undefined {
    switch (name) {
        case "input_ids": {
            return chunk;
        }
        case "attention_mask": {
            return chunk.map(() => 1);
        }
        case "token_type_ids": {
            return chunk.map(() => 0);
        }
        default: {
            return undefined;
        }
    }
}

/** 一轮的评分上下文：目标词向量与字数。 */
export class GuessWordRound {
    readonly word: string;
    readonly wordLength: number;

    readonly #scorer: GuessWordScorer;
    readonly #target: Float32Array;

    constructor(
        scorer: GuessWordScorer,
        word: string,
        target: Float32Array
    ) {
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
        return feedbackFor(score, this.wordLength);
    }
}

/**
 * BGE-small 中文整句评分器。
 *
 * 模型与 tokenizer 使用与 Python demo 相同的文件；首次缺失时下载到本地目录。
 * 初始化是显式的，插件可以在后台调用，避免阻塞 Bot 启动。
 */
export class GuessWordScorer {
    readonly #modelDir: string;
    readonly #logger: Logger | undefined;
    #state: GuessWordScorerState = "idle";
    #initPromise: Promise<void> | undefined;
    #tokenizer: Tokenizer | undefined;
    #session: InferenceSession | undefined;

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
        const promise = this.#initializeOnce();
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
        const vector = await this.embed(text);
        let dot = 0;
        for (let index = 0; index < target.length; index += 1) {
            dot += target[index] * vector[index];
        }
        const clipped = Math.max(-1, Math.min(1, dot));
        return Math.round(clipped * 1000) / 10;
    }

    async embed(text: string): Promise<Float32Array> {
        await this.ensureReady();
        const trimmed = text.trim();
        if (trimmed === "") {
            throw new Error("Cannot embed empty text.");
        }
        const tokenizer = this.#tokenizer;
        const session = this.#session;
        if (tokenizer === undefined || session === undefined) {
            throw new Error("Guess word scorer is not initialized.");
        }

        const encoding = tokenizer.encode(trimmed, {
            return_token_type_ids: true,
        });
        const hasSpecial =
            encoding.ids[0] === CLS_TOKEN_ID &&
            encoding.ids.at(-1) === SEP_TOKEN_ID;
        const content = hasSpecial
            ? encoding.ids.slice(1, -1)
            : [...encoding.ids];
        const chunks: number[][] = [];
        for (
            let offset = 0;
            offset < content.length;
            offset += MAX_CONTENT_TOKENS
        ) {
            const part = content.slice(offset, offset + MAX_CONTENT_TOKENS);
            chunks.push(
                hasSpecial ? [CLS_TOKEN_ID, ...part, SEP_TOKEN_ID] : part
            );
        }
        if (chunks.length === 0) {
            chunks.push([CLS_TOKEN_ID, SEP_TOKEN_ID]);
        }

        const vectors: Float32Array[] = [];
        const weights: number[] = [];
        for (const chunk of chunks) {
            const vector = await this.#runChunk(chunk);
            vectors.push(vector);
            weights.push(
                Math.max(
                    1,
                    chunk.length - (hasSpecial && chunk.length >= 2 ? 2 : 0)
                )
            );
        }

        const dimension = vectors[0].length;
        const average = new Float32Array(dimension);
        let totalWeight = 0;
        for (let index = 0; index < vectors.length; index += 1) {
            const weight = weights[index];
            totalWeight += weight;
            for (let offset = 0; offset < dimension; offset += 1) {
                average[offset] += vectors[index][offset] * weight;
            }
        }
        for (let index = 0; index < dimension; index += 1) {
            average[index] /= totalWeight;
        }
        return normalize(average);
    }

    async #load(): Promise<void> {
        await this.#ensureModelFiles();
        const tokenizerJson = JSON.parse(
            await readFile(path.join(this.#modelDir, "tokenizer.json"), "utf8")
        ) as object;
        const tokenizerConfig = JSON.parse(
            await readFile(
                path.join(this.#modelDir, "tokenizer_config.json"),
                "utf8"
            )
        ) as object;
        this.#tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);

        const session = await InferenceSession.create(
            path.join(this.#modelDir, "model_int8.onnx"),
            { intraOpNumThreads: 2, executionProviders: ["cpu"] }
        );
        for (const name of [
            "input_ids",
            "attention_mask",
            "token_type_ids",
        ]) {
            if (!session.inputNames.includes(name)) {
                throw new Error(`ONNX model is missing input "${name}".`);
            }
        }
        this.#session = session;
    }

    async #initializeOnce(): Promise<void> {
        try {
            await this.#load();
            this.#state = "ready";
            this.#logger?.info("Guess word scorer ready.");
        } catch (error) {
            this.#state = "failed";
            this.#logger?.error(
                "Failed to initialize guess word scorer.",
                error instanceof Error ? error.message : String(error)
            );
            throw error;
        }
    }

    async #ensureModelFiles(): Promise<void> {
        await mkdir(this.#modelDir, { recursive: true });
        for (const file of MODEL_FILES) {
            const target = path.join(this.#modelDir, file.name);
            try {
                await readFile(target);
                continue;
            } catch {
                // Missing file: download below.
            }

            const url = `${MODEL_BASE_URL}/${file.path}`;
            this.#logger?.info(`Downloading guess word model file: ${url}`);
            const response = await fetch(url, {
                signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
            });
            if (!response.ok) {
                throw new Error(
                    `Failed to download ${file.name}: HTTP ${response.status}`
                );
            }
            const buffer = Buffer.from(await response.arrayBuffer());
            if (buffer.byteLength === 0) {
                throw new Error(`Downloaded ${file.name} is empty.`);
            }
            const temporary = `${target}.tmp`;
            await writeFile(temporary, buffer);
            await rename(temporary, target);
        }
    }

    async #runChunk(chunk: number[]): Promise<Float32Array> {
        const session = this.#session;
        if (session === undefined) {
            throw new Error("Guess word scorer is not initialized.");
        }
        const feeds: Record<string, Tensor> = {};
        for (const name of session.inputNames) {
            const values = inputValuesFor(name, chunk);
            if (values === undefined) {
                throw new Error(`Unsupported ONNX input "${name}".`);
            }
            feeds[name] = new Tensor(
                "int64",
                BigInt64Array.from(values, BigInt),
                [1, values.length]
            );
        }

        const output = await session.run(feeds);
        const tensor = output[session.outputNames[0]];
        if (tensor === undefined) {
            throw new Error("ONNX model returned no output.");
        }
        const dimensions = tensor.dims;
        if (dimensions.length !== 3) {
            throw new Error(
                `Unexpected ONNX output shape: [${dimensions.join(", ")}]`
            );
        }
        // oxlint-disable-next-line prefer-destructuring -- ONNX 输出形状固定为 [batch, seq, hidden]
        const dimension = dimensions[2];
        const data = tensor.data as Float32Array;
        const vector = new Float32Array(dimension);
        for (let index = 0; index < dimension; index += 1) {
            vector[index] = data[index];
        }
        return normalize(vector);
    }
}

/** 与 Python demo 一致的三档提示；低于 40 返回 null。 */
export function guessWordFeedback(
    score: number,
    wordLength: number
): string | null {
    return feedbackFor(score, wordLength);
}
