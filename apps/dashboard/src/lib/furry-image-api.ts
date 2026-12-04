import { ApiError, apiFetch } from "./api";

export type FurrySummary = {
    id: number;
    name: string;
    aliases: string[];
    imageCount: number;
};

export type FurryImageSummary = {
    id: number;
    furryId: number;
    path: string;
    url: string;
};

export type FurryDetail = {
    id: number;
    name: string;
    aliases: string[];
    imageCount: number;
};

export type FurryImagePage = {
    images: FurryImageSummary[];
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
};

export const IMAGE_PAGE_SIZE = 24;

type FurryImagesQuery = {
    readonly page: number;
    readonly pageSize?: number;
    readonly signal?: AbortSignal;
};

export type FurryAliasResult = {
    alias: string;
    furryId: number;
};

export type FurryCreateResult = {
    id: number;
    name: string;
};

function fallbackMessage(response: Response): string {
    if (response.status === 401) {
        return "Token 无效或已过期";
    }
    if (response.status === 403) {
        return "没有访问权限";
    }
    return `API 返回 HTTP ${response.status}`;
}

async function readApiError(response: Response): Promise<ApiError> {
    let message = fallbackMessage(response);
    try {
        const body = (await response.json()) as { error?: unknown };
        if (typeof body.error === "string" && body.error !== "") {
            message = body.error;
        }
    } catch {
        return new ApiError(response.status, message);
    }
    return new ApiError(response.status, message);
}

export async function fetchFurrySummaries(
    signal?: AbortSignal
): Promise<FurrySummary[]> {
    const response = await apiFetch("/api/furry-image/furries", { signal });
    if (!response.ok) {
        throw await readApiError(response);
    }
    return (await response.json()) as FurrySummary[];
}

export async function fetchFurryDetail(
    id: number,
    signal?: AbortSignal
): Promise<FurryDetail> {
    const response = await apiFetch(`/api/furry-image/furries/${id}`, {
        signal,
    });
    if (!response.ok) {
        throw await readApiError(response);
    }
    return (await response.json()) as FurryDetail;
}

export async function fetchFurryImages(
    id: number,
    query: FurryImagesQuery
): Promise<FurryImagePage> {
    const parameters = new URLSearchParams({
        page: String(query.page),
        pageSize: String(query.pageSize ?? IMAGE_PAGE_SIZE),
    });
    const response = await apiFetch(
        `/api/furry-image/furries/${id}/images?${parameters.toString()}`,
        { signal: query.signal }
    );
    if (!response.ok) {
        throw await readApiError(response);
    }
    return (await response.json()) as FurryImagePage;
}

export async function createFurry(name: string): Promise<FurryCreateResult> {
    const response = await apiFetch("/api/furry-image/furries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
    });
    if (!response.ok) {
        throw await readApiError(response);
    }
    return (await response.json()) as FurryCreateResult;
}

export async function renameFurry(
    id: number,
    name: string
): Promise<FurryDetail> {
    const response = await apiFetch(`/api/furry-image/furries/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
    });
    if (!response.ok) {
        throw await readApiError(response);
    }
    return (await response.json()) as FurryDetail;
}

export async function deleteFurry(id: number): Promise<void> {
    const response = await apiFetch(`/api/furry-image/furries/${id}`, {
        method: "DELETE",
    });
    if (!response.ok) {
        throw await readApiError(response);
    }
}

export async function setFurryAlias(
    id: number,
    alias: string
): Promise<FurryAliasResult> {
    const response = await apiFetch(`/api/furry-image/furries/${id}/aliases`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alias }),
    });
    if (!response.ok) {
        throw await readApiError(response);
    }
    return (await response.json()) as FurryAliasResult;
}

export async function removeFurryAlias(
    id: number,
    alias: string
): Promise<void> {
    const response = await apiFetch(`/api/furry-image/furries/${id}/aliases`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alias }),
    });
    if (!response.ok) {
        throw await readApiError(response);
    }
}

export async function uploadFurryImage(
    id: number,
    file: File
): Promise<FurryImageSummary> {
    const form = new FormData();
    form.append("file", file);
    const response = await apiFetch(`/api/furry-image/furries/${id}/images`, {
        method: "POST",
        body: form,
    });
    if (!response.ok) {
        throw await readApiError(response);
    }
    return (await response.json()) as FurryImageSummary;
}

export async function deleteFurryImage(imageId: number): Promise<void> {
    const response = await apiFetch(`/api/furry-image/images/${imageId}`, {
        method: "DELETE",
    });
    if (!response.ok) {
        throw await readApiError(response);
    }
}

export async function fetchFurryImageBlob(
    url: string,
    signal?: AbortSignal
): Promise<Blob> {
    const response = await apiFetch(url, {
        signal,
        headers: { Accept: "image/*" },
    });
    if (!response.ok) {
        throw await readApiError(response);
    }
    return await response.blob();
}
