import { ApiError, apiFetch } from "./api";
import type { AuthUserSummary } from "./api";

type UsersResponse = {
    users: AuthUserSummary[];
};

type RolesResponse = {
    roles: string[];
};

/** 读取服务端错误体里的 message；没有时使用兜底文案。 */
async function readErrorMessage(
    response: Response,
    fallback: string
): Promise<string> {
    try {
        const body = (await response.json()) as { error?: unknown };
        if (typeof body.error === "string" && body.error.trim() !== "") {
            return body.error;
        }
    } catch {
        // 非 JSON 错误体使用兜底文案。
    }
    return fallback;
}

async function requestJson<T>(
    path: string,
    init: RequestInit,
    fallback: string
): Promise<T> {
    const response = await apiFetch(path, init);
    if (!response.ok) {
        throw new ApiError(
            response.status,
            await readErrorMessage(response, fallback)
        );
    }
    return (await response.json()) as T;
}

/** 加载用户列表；401 由 apiFetch 统一处理。 */
export async function fetchUsers(
    signal?: AbortSignal
): Promise<AuthUserSummary[]> {
    const data = await requestJson<UsersResponse>(
        "/api/auth/users",
        { signal },
        "无法加载用户"
    );
    return data.users;
}

/**
 * 加载已有角色目录。
 *
 * `auth-role-read` / `auth-role-manage` 不足时服务端返回 403；角色目录只用于
 * 筛选与建议，403 不应阻塞用户页，因此返回空数组由页面回退到用户角色并集。
 */
export async function fetchRoleCatalog(
    signal?: AbortSignal
): Promise<string[]> {
    try {
        const data = await requestJson<RolesResponse>(
            "/api/auth/roles",
            { signal },
            "无法加载角色目录"
        );
        return data.roles;
    } catch (error) {
        if (error instanceof ApiError && error.status === 403) {
            return [];
        }
        throw error;
    }
}

/** 整体替换用户角色数组。 */
export function updateUserRoles(
    userId: string,
    roles: readonly string[]
): Promise<AuthUserSummary> {
    return requestJson<AuthUserSummary>(
        `/api/auth/users/${encodeURIComponent(userId)}/roles`,
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ roles }),
        },
        "无法保存角色"
    );
}

/** 设置或取消用户 SuperUser 状态。 */
export function updateUserSuperUser(
    userId: string,
    superUser: boolean
): Promise<AuthUserSummary> {
    return requestJson<AuthUserSummary>(
        `/api/auth/users/${encodeURIComponent(userId)}/super-user`,
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ superUser }),
        },
        "无法更新超级用户"
    );
}
