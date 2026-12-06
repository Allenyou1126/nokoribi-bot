/* oxlint-disable max-lines, max-statements, no-await-in-loop, no-console -- worker 集中处理模型下载、分块推理与归一化；worker 内没有注入 logger */

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { parentPort } from "node:worker_threads";

import { Tokenizer } from "@huggingface/tokenizers";
import { InferenceSession, Tensor } from "onnxruntime-node";

import { zip } from "@/utils/zip-iterator";

import type {
    ScorerWorkerRequest,
    ScorerWorkerResponse,
} from "./scorer-protocol";

const MODEL_BASE_URL =
    "https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/main";
const MODEL_FILES = [
    { name: "model_int8.onnx", path: "onnx/model_int8.onnx" },
    { name: "tokenizer.json", path: "tokenizer.json" },
    { name: "tokenizer_config.json", path: "tokenizer_config.json" },
] as const;
const CLS_TOKEN_ID = 101;
const SEP_TOKEN_ID = 102;
const MAX_CONTENT_TOKENS = 510;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const WORD_VECTOR_CACHE_LIMIT = 20_000;

let tokenizer: Tokenizer | undefined;
let session: InferenceSession | undefined;
let initPromise: Promise<void> | undefined;
let initError: string | undefined;
const wordVectorCache = new Map<string, Float32Array>();

if (parentPort === null) {
    throw new Error("guess-word scorer worker must run inside a worker thread");
}
const port = parentPort;

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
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

async function ensureModelFiles(modelDir: string): Promise<void> {
    await mkdir(modelDir, { recursive: true });
    for (const file of MODEL_FILES) {
        const target = path.join(modelDir, file.name);
        try {
            await readFile(target);
            continue;
        } catch {
            // Missing file: download below.
        }

        const url = `${MODEL_BASE_URL}/${file.path}`;
        console.info(`Downloading guess word model file: ${url}`);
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

function initialize(modelDir: string): Promise<void> {
    if (initPromise !== undefined) {
        return initPromise;
    }
    initPromise = (async () => {
        await ensureModelFiles(modelDir);
        const tokenizerJson = JSON.parse(
            await readFile(path.join(modelDir, "tokenizer.json"), "utf8")
        ) as object;
        const tokenizerConfig = JSON.parse(
            await readFile(path.join(modelDir, "tokenizer_config.json"), "utf8")
        ) as object;
        tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);

        const inferenceSession = await InferenceSession.create(
            path.join(modelDir, "model_int8.onnx"),
            { intraOpNumThreads: 2, executionProviders: ["cpu"] }
        );
        for (const name of ["input_ids", "attention_mask", "token_type_ids"]) {
            if (!inferenceSession.inputNames.includes(name)) {
                throw new Error(`ONNX model is missing input "${name}".`);
            }
        }
        session = inferenceSession;
        console.info("Guess word scorer worker ready.");
    })().catch((error: unknown) => {
        initError = errorMessage(error);
        throw error;
    });
    return initPromise;
}

async function ensureInitialized(): Promise<void> {
    if (initPromise === undefined) {
        throw new Error("Guess word scorer worker is not initialized.");
    }
    await initPromise;
    if (initError !== undefined) {
        throw new Error(initError);
    }
    if (tokenizer === undefined || session === undefined) {
        throw new Error("Guess word scorer worker is not initialized.");
    }
}

async function runChunk(chunk: number[]): Promise<Float32Array> {
    if (session === undefined) {
        throw new Error("Guess word scorer worker is not initialized.");
    }
    const feeds: Record<string, Tensor> = {};
    for (const name of session.inputNames) {
        const values = inputValuesFor(name, chunk);
        if (values === undefined) {
            throw new Error(`Unsupported ONNX input "${name}".`);
        }
        feeds[name] = new Tensor("int64", BigInt64Array.from(values, BigInt), [
            1,
            values.length,
        ]);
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

async function embed(text: string): Promise<Float32Array> {
    await ensureInitialized();
    const trimmed = text.trim();
    if (trimmed === "") {
        throw new Error("Cannot embed empty text.");
    }
    if (tokenizer === undefined) {
        throw new Error("Guess word scorer worker is not initialized.");
    }

    const encoding = tokenizer.encode(trimmed, {
        return_token_type_ids: true,
    });
    const hasSpecial =
        encoding.ids[0] === CLS_TOKEN_ID &&
        encoding.ids.at(-1) === SEP_TOKEN_ID;
    const content = hasSpecial ? encoding.ids.slice(1, -1) : [...encoding.ids];
    const chunks: number[][] = [];
    for (
        let offset = 0;
        offset < content.length;
        offset += MAX_CONTENT_TOKENS
    ) {
        const part = content.slice(offset, offset + MAX_CONTENT_TOKENS);
        chunks.push(hasSpecial ? [CLS_TOKEN_ID, ...part, SEP_TOKEN_ID] : part);
    }
    if (chunks.length === 0) {
        chunks.push([CLS_TOKEN_ID, SEP_TOKEN_ID]);
    }

    const vectors: Float32Array[] = [];
    const weights: number[] = [];
    for (const chunk of chunks) {
        const vector = await runChunk(chunk);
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

async function embedWordCached(word: string): Promise<Float32Array> {
    const trimmed = word.trim();
    if (trimmed === "") {
        throw new Error("Cannot embed empty text.");
    }
    const cached = wordVectorCache.get(trimmed);
    if (cached !== undefined) {
        return cached;
    }
    const vector = await embed(trimmed);
    if (wordVectorCache.size >= WORD_VECTOR_CACHE_LIMIT) {
        const oldest = wordVectorCache.keys().next().value;
        if (oldest !== undefined) {
            wordVectorCache.delete(oldest);
        }
    }
    wordVectorCache.set(trimmed, vector);
    return vector;
}

async function embedWords(
    words: readonly string[]
): Promise<Float32Array[]> {
    const vectors: Float32Array[] = [];
    for (const word of words) {
        vectors.push(await embedWordCached(word));
    }
    return vectors;
}

async function score(text: string, target: Float32Array): Promise<number> {
    const textVec = await embed(text);
    const dot = [...zip(target, textVec)]
        .map(([a, b]) => (a ?? 0) * (b ?? 0))
        .reduce((prev, cur) => prev + cur);
    const clipped = Math.max(-1, Math.min(1, dot));
    return Math.round(clipped * 1000) / 10;
}

async function handle(message: ScorerWorkerRequest): Promise<void> {
    switch (message.type) {
        case "init": {
            try {
                await initialize(message.modelDir);
                port.postMessage({
                    type: "ready",
                } satisfies ScorerWorkerResponse);
            } catch (error) {
                port.postMessage({
                    type: "init-error",
                    message: errorMessage(error),
                } satisfies ScorerWorkerResponse);
            }
            return;
        }
        case "embed": {
            try {
                const vector = await embed(message.text);
                port.postMessage({
                    type: "result",
                    id: message.id,
                    value: vector,
                } satisfies ScorerWorkerResponse);
            } catch (error) {
                port.postMessage({
                    type: "failure",
                    id: message.id,
                    message: errorMessage(error),
                } satisfies ScorerWorkerResponse);
            }
            return;
        }
        case "embedWords": {
            try {
                const vectors = await embedWords(message.words);
                port.postMessage({
                    type: "result",
                    id: message.id,
                    value: vectors,
                } satisfies ScorerWorkerResponse);
            } catch (error) {
                port.postMessage({
                    type: "failure",
                    id: message.id,
                    message: errorMessage(error),
                } satisfies ScorerWorkerResponse);
            }
            return;
        }
        case "score": {
            try {
                const value = await score(message.text, message.target);
                port.postMessage({
                    type: "result",
                    id: message.id,
                    value,
                } satisfies ScorerWorkerResponse);
            } catch (error) {
                port.postMessage({
                    type: "failure",
                    id: message.id,
                    message: errorMessage(error),
                } satisfies ScorerWorkerResponse);
            }
            return;
        }
        default: {
            const exhaustive: never = message;
            throw new Error(`Unknown scorer message: ${String(exhaustive)}`);
        }
    }
}

port.on("message", (message: ScorerWorkerRequest) => {
    void handle(message).catch((error: unknown) => {
        console.error("Guess word scorer worker failed.", error);
    });
});
