/* oxlint-disable no-await-in-loop -- 导入按顺序写库，保持同名词库覆盖的确定性 */

import type { Context, Hono } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";

import { requireRole, tokenAuth } from "@/libs/auth";
import {
    badRequest,
    conflict,
    notFound,
} from "@/libs/auth/responses";

import {
    GuessWordInUseError,
    GuessWordNotFoundError,
    GuessWordValidationError,
} from "./errors";
import type { GuessWordStore } from "./store";
import type { GuessWordBankDetail } from "./types";

export const GUESS_WORD_ROLE = "guess-word";
const BASE_PATH = "/guess-word/banks";

const BankNameSchema = z.string().trim().min(1).max(50);
const WordSchema = z.string().trim().min(1).max(64);
const WordsSchema = z.array(WordSchema);

const CreateBankSchema = z.object({
    name: BankNameSchema,
    words: WordsSchema,
    isHintBank: z.boolean().optional(),
});

const UpdateBankSchema = z
    .object({
        name: BankNameSchema.optional(),
        words: WordsSchema.optional(),
        isHintBank: z.boolean().optional(),
    })
    .refine(
        (value) =>
            value.name !== undefined ||
            value.words !== undefined ||
            value.isHintBank !== undefined,
        "At least one field must be provided."
    );

const ImportSchema = z.object({
    mode: z.enum(["split", "merge"]),
    name: BankNameSchema.optional(),
    data: z.unknown(),
});

type ImportGroup = {
    readonly name: string;
    readonly words: readonly string[];
};

function respondError(c: Context, error: unknown, inUseStatus = 409): Response {
    if (error instanceof GuessWordValidationError) {
        return badRequest(c, error.message);
    }
    if (error instanceof GuessWordNotFoundError) {
        return notFound(c, error.message);
    }
    if (error instanceof GuessWordInUseError) {
        return inUseStatus === 409
            ? conflict(c, error.message)
            : badRequest(c, error.message);
    }
    throw error;
}

function parseWords(value: unknown): string[] {
    if (
        !Array.isArray(value) ||
        !value.every((item) => typeof item === "string")
    ) {
        throw new GuessWordValidationError(
            "Import data must be an array of strings or an object of string arrays."
        );
    }
    return value;
}

function parseImportGroups(input: z.infer<typeof ImportSchema>): ImportGroup[] {
    const { data, mode, name } = input;
    if (Array.isArray(data)) {
        return [{ name: name ?? "导入词库", words: parseWords(data) }];
    }
    if (data === null || typeof data !== "object") {
        throw new GuessWordValidationError(
            "Import data must be an array of strings or an object of string arrays."
        );
    }

    const entries = Object.entries(data as Record<string, unknown>);
    if (mode === "split") {
        return entries.map(([bankName, words]) => ({
            name: bankName,
            words: parseWords(words),
        }));
    }
    return [
        {
            name: name ?? "导入词库",
            words: entries.flatMap(([, words]) => parseWords(words)),
        },
    ];
}

async function importBanks(
    store: GuessWordStore,
    groups: readonly ImportGroup[]
): Promise<
    {
        readonly id: string;
        readonly name: string;
        readonly wordCount: number;
        readonly replaced: boolean;
    }[]
> {
    const existing = await store.listBanks();
    const results: {
        id: string;
        name: string;
        wordCount: number;
        replaced: boolean;
    }[] = [];

    for (const group of groups) {
        const match = existing.find(
            (bank) =>
                bank.name.toLocaleLowerCase() ===
                group.name.toLocaleLowerCase()
        );
        const bank =
            match === undefined
                ? await store.createBank({
                      name: group.name,
                      words: group.words,
                  })
                : await store.updateBank(match.id, {
                      name: group.name,
                      words: group.words,
                  });
        results.push({
            id: bank.id,
            name: bank.name,
            wordCount: bank.words.length,
            replaced: match !== undefined,
        });
    }
    return results;
}

const validateCreate = validator("json", (value, c) => {
    const result = CreateBankSchema.safeParse(value);
    if (!result.success) {
        return c.json(
            {
                error: "Invalid request.",
                details: z.prettifyError(result.error),
            },
            400
        );
    }
    return result.data;
});

const validateUpdate = validator("json", (value, c) => {
    const result = UpdateBankSchema.safeParse(value);
    if (!result.success) {
        return c.json(
            {
                error: "Invalid request.",
                details: z.prettifyError(result.error),
            },
            400
        );
    }
    return result.data;
});

const validateImport = validator("json", (value, c) => {
    const result = ImportSchema.safeParse(value);
    if (!result.success) {
        return c.json(
            {
                error: "Invalid request.",
                details: z.prettifyError(result.error),
            },
            400
        );
    }
    return result.data;
});

/** 注册 `/api/guess-word/banks` 的管理 API。 */
export function registerGuessWordApi(
    api: Hono,
    dependencies: {
        readonly store: GuessWordStore;
        readonly onBankChanged?: (bankId: string) => void;
    }
): void {
    const { store, onBankChanged } = dependencies;

    api.use(`${BASE_PATH}/*`, tokenAuth(), requireRole(GUESS_WORD_ROLE));

    api.get(BASE_PATH, async (c) =>
        c.json({ banks: await store.listBanks() })
    );

    api.get(`${BASE_PATH}/:id`, async (c) => {
        try {
            return c.json(await store.getBank(c.req.param("id")));
        } catch (error) {
            return respondError(c, error);
        }
    });

    api.post(BASE_PATH, validateCreate, async (c) => {
        const input = c.req.valid("json");
        try {
            const bank = await store.createBank(input);
            onBankChanged?.(bank.id);
            return c.json(bank, 201);
        } catch (error) {
            return respondError(c, error, 400);
        }
    });

    api.put(`${BASE_PATH}/:id`, validateUpdate, async (c) => {
        const input = c.req.valid("json");
        try {
            const bank = await store.updateBank(c.req.param("id"), input);
            onBankChanged?.(bank.id);
            return c.json(bank);
        } catch (error) {
            return respondError(c, error, 400);
        }
    });

    api.delete(`${BASE_PATH}/:id`, async (c) => {
        try {
            const removed = await store.deleteBank(c.req.param("id"));
            return removed ? c.body(null, 204) : notFound(c, "Bank not found.");
        } catch (error) {
            return respondError(c, error);
        }
    });

    api.post(`${BASE_PATH}/import`, validateImport, async (c) => {
        const input = c.req.valid("json");
        try {
            const groups = parseImportGroups(input);
            const banks = await importBanks(store, groups);
            for (const bank of banks) {
                onBankChanged?.(bank.id);
            }
            return c.json({ banks });
        } catch (error) {
            return respondError(c, error, 400);
        }
    });
}

export type GuessWordBankResponse = GuessWordBankDetail;
