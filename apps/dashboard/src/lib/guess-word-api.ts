import { ApiError, apiFetch } from "@/lib/api";

export type GuessWordBankSummary = {
    readonly id: string;
    readonly name: string;
    readonly wordCount: number;
    readonly usedByGroups: number;
    readonly isHintBank: boolean;
    readonly createdAt: string;
    readonly updatedAt: string;
};

export type GuessWordBankDetail = {
    readonly id: string;
    readonly name: string;
    readonly words: readonly string[];
    readonly isHintBank: boolean;
    readonly createdAt: string;
    readonly updatedAt: string;
};

export type GuessWordImportMode = "split" | "merge";

export type GuessWordImportBank = {
    readonly id: string;
    readonly name: string;
    readonly wordCount: number;
    readonly replaced: boolean;
};

export type GuessWordImportResult = {
    readonly banks: readonly GuessWordImportBank[];
};

async function errorMessage(response: Response): Promise<string> {
    try {
        const body = (await response.json()) as {
            error?: string;
            details?: string;
        };
        if (body.details !== undefined && body.details !== "") {
            return body.details;
        }
        if (body.error !== undefined && body.error !== "") {
            return body.error;
        }
    } catch {
        // Fall through to the HTTP status.
    }
    return `API 返回 HTTP ${response.status}`;
}

async function ensureOk(response: Response): Promise<Response> {
    if (!response.ok) {
        throw new ApiError(response.status, await errorMessage(response));
    }
    return response;
}

export async function fetchGuessWordBanks(
    signal?: AbortSignal
): Promise<GuessWordBankSummary[]> {
    const response = await apiFetch("/api/guess-word/banks", { signal });
    await ensureOk(response);
    const body = (await response.json()) as {
        banks: GuessWordBankSummary[];
    };
    return body.banks;
}

export async function fetchGuessWordBank(
    bankId: string,
    signal?: AbortSignal
): Promise<GuessWordBankDetail> {
    const response = await apiFetch(
        `/api/guess-word/banks/${encodeURIComponent(bankId)}`,
        { signal }
    );
    await ensureOk(response);
    return (await response.json()) as GuessWordBankDetail;
}

export async function createGuessWordBank(input: {
    readonly name: string;
    readonly words: readonly string[];
    readonly isHintBank?: boolean;
}): Promise<GuessWordBankDetail> {
    const response = await apiFetch("/api/guess-word/banks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
    });
    await ensureOk(response);
    return (await response.json()) as GuessWordBankDetail;
}

export async function updateGuessWordBank(
    bankId: string,
    input: {
        readonly name?: string;
        readonly words?: readonly string[];
        readonly isHintBank?: boolean;
    }
): Promise<GuessWordBankDetail> {
    const response = await apiFetch(
        `/api/guess-word/banks/${encodeURIComponent(bankId)}`,
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
        }
    );
    await ensureOk(response);
    return (await response.json()) as GuessWordBankDetail;
}

export async function deleteGuessWordBank(bankId: string): Promise<void> {
    const response = await apiFetch(
        `/api/guess-word/banks/${encodeURIComponent(bankId)}`,
        { method: "DELETE" }
    );
    await ensureOk(response);
}

export async function importGuessWordBanks(input: {
    readonly mode: GuessWordImportMode;
    readonly data: unknown;
    readonly name?: string;
}): Promise<GuessWordImportResult> {
    const response = await apiFetch("/api/guess-word/banks/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
    });
    await ensureOk(response);
    return (await response.json()) as GuessWordImportResult;
}
