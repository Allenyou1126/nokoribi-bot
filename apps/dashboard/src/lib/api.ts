/* oxlint-disable max-lines -- 统一维护 Dashboard API 客户端，按模块追加类型与函数 */

export type DatabaseHealth = {
    driver: "sqlite";
    status: "ok";
    latencyMs: number;
};

export type HealthResponse = {
    status: "ok";
    service: string;
    version: string;
    uptime: number;
    timestamp: string;
    database: DatabaseHealth;
};

export type AuthTokenInfo = {
    hint: string;
    createdAt: string;
    expiresAt: string | null;
    lastUsedAt: string | null;
};

export type AuthUser = {
    id: string;
    appId: string;
    openidHint: string;
    source: string;
    superUser: boolean;
    roles: string[];
};

export type AuthSession = {
    user: AuthUser;
    token: AuthTokenInfo;
};

export type AuthUserSummary = AuthUser & {
    token: AuthTokenInfo | null;
    createdAt: string;
    updatedAt: string;
};

export const AUTH_TOKEN_STORAGE_KEY = "nokoribi.auth.token.v1";

/** API 返回非 2xx 时抛出的错误。 */
export class ApiError extends Error {
    readonly status: number;

    constructor(status: number, message: string) {
        super(message);
        this.name = "ApiError";
        this.status = status;
    }
}

/** 去掉用户可能粘贴进来的 `Bearer ` 前缀与首尾空白。 */
export function normalizeTokenInput(value: string): string {
    const trimmed = value.trim();
    return trimmed.replace(/^bearer\s+/iu, "").trim();
}

/** 读取本地保存的 Token；localStorage 不可用时返回 null。 */
export function getStoredToken(): string | null {
    try {
        const token = globalThis.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
        if (token === null || token.trim() === "") {
            return null;
        }
        return token;
    } catch {
        return null;
    }
}

/** 保存 Token；隐私模式或存储不可用时抛出错误。 */
export function storeToken(token: string): void {
    const normalized = normalizeTokenInput(token);
    if (normalized === "") {
        throw new Error("Token 不能为空");
    }
    globalThis.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, normalized);
}

/** 清除本地 Token；重复调用安全。 */
export function clearStoredToken(): void {
    try {
        globalThis.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    } catch {
        // 存储不可用时没有可清理的状态。
    }
}

async function readJson<T>(response: Response): Promise<T> {
    return (await response.json()) as T;
}

function errorMessage(response: Response): string {
    if (response.status === 401) {
        return "Token 无效或已过期";
    }
    if (response.status === 403) {
        return "没有访问权限";
    }
    return `API 返回 HTTP ${response.status}`;
}

async function postLoginWithToken(token: string): Promise<AuthSession> {
    const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
        },
    });
    if (!response.ok) {
        throw new ApiError(response.status, errorMessage(response));
    }
    return readJson<AuthSession>(response);
}

/**
 * 用候选 Token 登录；成功后才由调用方持久化。
 *
 * 这个请求故意不走 `apiFetch`，避免登录校验的 401 触发全局登出事件。
 */
export function loginWithToken(token: string): Promise<AuthSession> {
    return postLoginWithToken(normalizeTokenInput(token));
}

/** 使用已保存的 Token 恢复/校验会话；失败时抛出 `ApiError`。 */
export function restoreSession(token: string): Promise<AuthSession> {
    return postLoginWithToken(token);
}

/** 带 Bearer Token 的 API 请求；401 时清除本地 Token 并广播事件。 */
export async function apiFetch(
    path: string,
    init: RequestInit = {}
): Promise<Response> {
    const token = getStoredToken();
    const headers = new Headers(init.headers);
    if (!headers.has("Accept")) {
        headers.set("Accept", "application/json");
    }
    if (token !== null) {
        headers.set("Authorization", `Bearer ${token}`);
    }

    const response = await fetch(path, { ...init, headers });
    if (response.status === 401) {
        clearStoredToken();
        globalThis.dispatchEvent(new Event("nokoribi:unauthorized"));
    }
    return response;
}

/** 吊销当前 Token；成功后清除本地副本。 */
export async function revokeCurrentToken(): Promise<void> {
    const response = await apiFetch("/api/auth/token", { method: "DELETE" });
    if (!response.ok && response.status !== 401) {
        throw new ApiError(response.status, errorMessage(response));
    }
    clearStoredToken();
}

export async function fetchHealth(
    signal?: AbortSignal
): Promise<HealthResponse> {
    const response = await fetch("/api/health", {
        signal,
        headers: { Accept: "application/json" },
    });

    if (!response.ok) {
        throw new Error(`API 返回 HTTP ${response.status}`);
    }

    return (await response.json()) as HealthResponse;
}

export type KeywordBombGroup = {
    groupId: string;
    name: string;
    configured: boolean;
    updatedAt: string;
};

export type KeywordBombGroupsResponse = {
    groups: KeywordBombGroup[];
};

export type KeywordBombConfig = {
    groupId: string;
    keywords: string[];
    delayMinSeconds: number;
    delayMaxSeconds: number;
    muteSeconds: number;
    createdAt: string;
    updatedAt: string;
};

export type KeywordBombConfigInput = {
    keywords: string[];
    delayMinSeconds: number;
    delayMaxSeconds: number;
    muteSeconds: number;
};

export async function fetchKeywordBombGroups(
    signal?: AbortSignal
): Promise<KeywordBombGroup[]> {
    const response = await apiFetch("/api/keyword-bomb/groups", { signal });
    if (!response.ok) {
        throw new ApiError(response.status, errorMessage(response));
    }
    const data = (await response.json()) as KeywordBombGroupsResponse;
    return data.groups;
}

export async function fetchKeywordBombConfig(
    groupId: string,
    signal?: AbortSignal
): Promise<KeywordBombConfig | null> {
    const response = await apiFetch(
        `/api/keyword-bomb/${encodeURIComponent(groupId)}`,
        { signal }
    );
    if (response.status === 404) {
        return null;
    }
    if (!response.ok) {
        throw new ApiError(response.status, errorMessage(response));
    }
    return (await response.json()) as KeywordBombConfig;
}

export async function saveKeywordBombConfig(
    groupId: string,
    input: KeywordBombConfigInput
): Promise<KeywordBombConfig> {
    const response = await apiFetch(
        `/api/keyword-bomb/${encodeURIComponent(groupId)}`,
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
        }
    );
    if (!response.ok) {
        throw new ApiError(response.status, errorMessage(response));
    }
    return (await response.json()) as KeywordBombConfig;
}

export async function deleteKeywordBombConfig(groupId: string): Promise<void> {
    const response = await apiFetch(
        `/api/keyword-bomb/${encodeURIComponent(groupId)}`,
        { method: "DELETE" }
    );
    if (!response.ok && response.status !== 404) {
        throw new ApiError(response.status, errorMessage(response));
    }
}

export type JoinApprovalGroup = {
    groupId: string;
    name: string;
    configured: boolean;
    enabled: boolean;
    updatedAt: string;
};

export type JoinApprovalGroupsResponse = {
    groups: JoinApprovalGroup[];
    permissionErrors: number;
};

export type JoinApprovalConfig = {
    groupId: string;
    enabled: boolean;
    keywordsEnabled: boolean;
    keywords: string[];
    createdAt: string;
    updatedAt: string;
};

export type JoinApprovalConfigInput = {
    enabled?: boolean;
    keywordsEnabled?: boolean;
    keywords?: string[];
    expectedUpdatedAt?: string;
};

export async function fetchJoinApprovalGroups(
    signal?: AbortSignal
): Promise<JoinApprovalGroupsResponse> {
    const response = await apiFetch("/api/join-approval/groups", { signal });
    if (!response.ok) {
        throw new ApiError(response.status, errorMessage(response));
    }
    return (await response.json()) as JoinApprovalGroupsResponse;
}

export async function fetchJoinApprovalConfig(
    groupId: string,
    signal?: AbortSignal
): Promise<JoinApprovalConfig | null> {
    const response = await apiFetch(
        `/api/join-approval/${encodeURIComponent(groupId)}`,
        { signal }
    );
    if (response.status === 404) {
        return null;
    }
    if (!response.ok) {
        throw new ApiError(response.status, errorMessage(response));
    }
    return (await response.json()) as JoinApprovalConfig;
}

export async function saveJoinApprovalConfig(
    groupId: string,
    input: JoinApprovalConfigInput
): Promise<JoinApprovalConfig> {
    const response = await apiFetch(
        `/api/join-approval/${encodeURIComponent(groupId)}`,
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
        }
    );
    if (!response.ok) {
        throw new ApiError(response.status, errorMessage(response));
    }
    return (await response.json()) as JoinApprovalConfig;
}
