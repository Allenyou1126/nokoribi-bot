/* oxlint-disable max-lines, react/set-state-in-effect, react/exhaustive-effect-dependencies -- 页面集中管理用户列表、权限门禁与编辑弹窗状态 */
import { notifications } from "@mantine/notifications";
import {
    ArrowLeft,
    CircleAlert,
    Key,
    RefreshCw,
    Search,
    ShieldAlert,
    ShieldCheck,
    Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { Link } from "react-router";

import { capabilitiesFor } from "@/auth/permissions";
import { useAuth } from "@/auth/useAuth";
import { UserEditorModal } from "@/components/users/UserEditorModal";
import { UserTable } from "@/components/users/UserTable";
import { ApiError } from "@/lib/api";
import type { AuthUserSummary } from "@/lib/api";
import { fetchRoleCatalog, fetchUsers } from "@/lib/users-api";

const NO_ROLE_FILTER = "__none__";

type ListState = "loading" | "ready" | "error";

function mergeRoles(
    catalog: readonly string[],
    users: readonly AuthUserSummary[]
): string[] {
    const roles = new Set(catalog);
    for (const user of users) {
        for (const role of user.roles) {
            roles.add(role);
        }
    }
    return [...roles].toSorted((left, right) => left.localeCompare(right));
}

function filterUsers(
    users: readonly AuthUserSummary[],
    query: string,
    roleFilter: string
): AuthUserSummary[] {
    const needle = query.trim().toLowerCase();
    return users.filter((user) => {
        if (roleFilter === NO_ROLE_FILTER) {
            if (user.roles.length > 0) {
                return false;
            }
        } else if (roleFilter !== "" && !user.roles.includes(roleFilter)) {
            return false;
        }
        if (needle === "") {
            return true;
        }
        const haystack =
            `${user.openidHint} ${user.appId} ${user.source} ${user.roles.join(" ")}`.toLowerCase();
        return haystack.includes(needle);
    });
}

function StatCard({
    icon,
    label,
    value,
}: {
    readonly icon: LucideIcon;
    readonly label: string;
    readonly value: string | number;
}) {
    const Icon = icon;
    return (
        <div className="stat-card">
            <span className="stat-icon">
                <Icon size={18} strokeWidth={1.8} />
            </span>
            <div>
                <div className="stat-label">{label}</div>
                <p className="stat-value">{value}</p>
            </div>
        </div>
    );
}

function Stats({
    userCount,
    roleCount,
    superUserCount,
    loading,
}: {
    readonly userCount: number;
    readonly roleCount: number;
    readonly superUserCount: number;
    readonly loading: boolean;
}) {
    return (
        <div className="stat-row" aria-label="用户统计">
            <StatCard
                icon={Users}
                label="用户"
                value={loading ? "—" : userCount}
            />
            <StatCard
                icon={Key}
                label="角色"
                value={loading ? "—" : roleCount}
            />
            <StatCard
                icon={ShieldCheck}
                label="超级用户"
                value={loading ? "—" : superUserCount}
            />
        </div>
    );
}

function PageHead({
    readOnly,
    loading,
    onRefresh,
}: {
    readonly readOnly: boolean;
    readonly loading: boolean;
    readonly onRefresh: () => void;
}) {
    return (
        <div className="page-head">
            <div>
                <h1 className="page-title">用户与角色</h1>
                <p className="page-lede">管理控制台用户、角色与访问权限。</p>
            </div>
            <div className="page-actions">
                {readOnly ? (
                    <span className="pill pill--primary">只读</span>
                ) : null}
                <button
                    className="btn btn--secondary"
                    type="button"
                    onClick={onRefresh}
                    disabled={loading}
                    aria-busy={loading}
                >
                    <RefreshCw size={15} strokeWidth={1.8} />
                    刷新
                </button>
            </div>
        </div>
    );
}

function UserToolbar({
    query,
    roleFilter,
    roles,
    count,
    onQueryChange,
    onRoleFilterChange,
}: {
    readonly query: string;
    readonly roleFilter: string;
    readonly roles: readonly string[];
    readonly count: number;
    readonly onQueryChange: (value: string) => void;
    readonly onRoleFilterChange: (value: string) => void;
}) {
    const handleQuery = useCallback(
        (event: ChangeEvent<HTMLInputElement>) => {
            onQueryChange(event.target.value);
        },
        [onQueryChange]
    );
    const handleRole = useCallback(
        (event: ChangeEvent<HTMLSelectElement>) => {
            onRoleFilterChange(event.target.value);
        },
        [onRoleFilterChange]
    );

    return (
        <div className="toolbar">
            <label className="search">
                <Search className="search__icon" size={15} strokeWidth={1.8} />
                <input
                    className="input"
                    type="search"
                    value={query}
                    onChange={handleQuery}
                    placeholder="搜索 OpenID、AppID 或角色"
                    aria-label="搜索用户"
                />
            </label>
            <select
                className="select"
                value={roleFilter}
                onChange={handleRole}
                aria-label="按角色筛选"
            >
                <option value="">全部角色</option>
                <option value={NO_ROLE_FILTER}>无角色</option>
                {roles.map((role) => (
                    <option key={role} value={role}>
                        {role}
                    </option>
                ))}
            </select>
            <span className="toolbar__spacer" />
            <span className="um-toolbar-count">{count} 位用户</span>
        </div>
    );
}

function AccessGate({
    retrying,
    onRetry,
}: {
    readonly retrying: boolean;
    readonly onRetry: () => void;
}) {
    return (
        <section className="panel um-gate">
            <div className="um-gate__inner">
                <span className="um-gate__icon">
                    <ShieldAlert size={24} strokeWidth={1.8} />
                </span>
                <h2>权限不足</h2>
                <p>
                    你没有查看用户与角色的权限。请联系管理员为你的账号开通权限。
                </p>
                <div className="um-gate__actions">
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={onRetry}
                        disabled={retrying}
                    >
                        <RefreshCw size={14} strokeWidth={1.8} />
                        {retrying ? "检查中…" : "重新检查权限"}
                    </button>
                    <Link className="btn btn--ghost" to="/">
                        <ArrowLeft size={14} strokeWidth={1.8} />
                        回到概览
                    </Link>
                </div>
            </div>
        </section>
    );
}

function ErrorPanel({ onRetry }: { readonly onRetry: () => void }) {
    return (
        <section className="panel um-gate um-gate--error" role="alert">
            <div className="um-gate__inner">
                <span className="um-gate__icon">
                    <CircleAlert size={24} strokeWidth={1.8} />
                </span>
                <h2>无法加载用户</h2>
                <p>请求 API 失败，请稍后重试。</p>
                <div className="um-gate__actions">
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={onRetry}
                    >
                        <RefreshCw size={14} strokeWidth={1.8} />
                        重试
                    </button>
                </div>
            </div>
        </section>
    );
}

function LoadingPanel() {
    return (
        <section className="panel um-loading">
            <output>正在加载用户…</output>
        </section>
    );
}

function EmptyState({
    hasUsers,
    onClear,
}: {
    readonly hasUsers: boolean;
    readonly onClear: () => void;
}) {
    return (
        <section className="panel um-empty-panel">
            <div className="um-empty-panel__inner">
                <span className="um-empty-cell__icon">
                    <Users size={18} strokeWidth={1.8} />
                </span>
                <strong>{hasUsers ? "没有匹配的用户" : "还没有用户"}</strong>
                <span>
                    {hasUsers
                        ? "换一个 OpenID、AppID 或角色名试试。"
                        : "用户首次私聊 Bot 发送 /token 后会出现在这里。"}
                </span>
                {hasUsers ? (
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={onClear}
                    >
                        清除筛选
                    </button>
                ) : null}
            </div>
        </section>
    );
}

// oxlint-disable-next-line max-lines-per-function, max-statements -- 页面集中管理加载、门禁、筛选与编辑弹窗状态
export function UsersPage() {
    const { user, roles, reloadSession } = useAuth();
    const capabilities = capabilitiesFor(user, roles);
    const requestIdRef = useRef(0);
    const [users, setUsers] = useState<AuthUserSummary[]>([]);
    const [catalog, setCatalog] = useState<string[]>([]);
    const [listState, setListState] = useState<ListState>("loading");
    const [forbidden, setForbidden] = useState(false);
    const [retrying, setRetrying] = useState(false);
    const [retryToken, setRetryToken] = useState(0);
    const [query, setQuery] = useState("");
    const [roleFilter, setRoleFilter] = useState("");
    const [editingId, setEditingId] = useState<string | null>(null);

    // oxlint-disable-next-line max-statements -- 加载集中处理列表、角色目录、403 门禁与选中态回收
    const loadUsers = useCallback(async (signal?: AbortSignal) => {
        const requestId = requestIdRef.current + 1;
        requestIdRef.current = requestId;
        setListState("loading");
        try {
            const [nextUsers, nextRoles] = await Promise.all([
                fetchUsers(signal),
                fetchRoleCatalog(signal).catch(() => []),
            ]);
            if (signal?.aborted || requestId !== requestIdRef.current) {
                return;
            }
            const nextCatalog = mergeRoles(nextRoles, nextUsers);
            setUsers(nextUsers);
            setCatalog(nextCatalog);
            setRoleFilter((current) =>
                current === "" ||
                current === NO_ROLE_FILTER ||
                nextCatalog.includes(current)
                    ? current
                    : ""
            );
            setForbidden(false);
            setListState("ready");
            setEditingId((current) =>
                current !== null &&
                nextUsers.some((item) => item.id === current)
                    ? current
                    : null
            );
        } catch (error) {
            if (signal?.aborted || requestId !== requestIdRef.current) {
                return;
            }
            if (error instanceof ApiError && error.status === 403) {
                setForbidden(true);
                setListState("ready");
                return;
            }
            setListState("error");
        }
    }, []);

    useEffect(() => {
        if (!capabilities.canReadUsers) {
            return;
        }
        const controller = new AbortController();
        void loadUsers(controller.signal);
        return () => controller.abort();
    }, [capabilities.canReadUsers, loadUsers, retryToken]);

    const handleRetryAccess = useCallback(async () => {
        setRetrying(true);
        try {
            await reloadSession();
            setForbidden(false);
            setRetryToken((current) => current + 1);
        } catch (error) {
            if (error instanceof ApiError && error.status === 401) {
                return;
            }
            notifications.show({
                title: "无法检查权限",
                message: "请稍后重试。",
                color: "red",
            });
        } finally {
            setRetrying(false);
        }
    }, [reloadSession]);

    const handleRefresh = useCallback(() => {
        if (capabilities.canReadUsers && !forbidden) {
            void loadUsers();
            return;
        }
        void handleRetryAccess();
    }, [capabilities.canReadUsers, forbidden, handleRetryAccess, loadUsers]);

    const handleGateRetry = useCallback(() => {
        void handleRetryAccess();
    }, [handleRetryAccess]);

    const handleErrorRetry = useCallback(() => {
        void loadUsers();
    }, [loadUsers]);

    const handleCloseEditor = useCallback(() => {
        setEditingId(null);
    }, []);

    const handleUpdated = useCallback(
        (updated: AuthUserSummary) => {
            requestIdRef.current += 1;
            setListState("ready");
            setForbidden(false);
            const nextUsers = users.map((item) =>
                item.id === updated.id ? updated : item
            );
            const nextCatalog = mergeRoles([], nextUsers);
            setUsers(nextUsers);
            setCatalog(nextCatalog);
            setRoleFilter((current) =>
                current === "" ||
                current === NO_ROLE_FILTER ||
                nextCatalog.includes(current)
                    ? current
                    : ""
            );
            if (updated.id === user?.id) {
                void reloadSession().catch((error) => {
                    if (error instanceof ApiError && error.status === 401) {
                        return;
                    }
                    notifications.show({
                        title: "会话刷新失败",
                        message: "权限已保存，请手动刷新页面。",
                        color: "red",
                    });
                });
            }
        },
        [reloadSession, user?.id, users]
    );

    const handleReload = useCallback(() => {
        void loadUsers();
    }, [loadUsers]);

    const handleEdit = useCallback((target: AuthUserSummary) => {
        setEditingId(target.id);
    }, []);

    const handleQueryChange = useCallback((value: string) => {
        setQuery(value);
    }, []);
    const handleRoleFilterChange = useCallback((value: string) => {
        setRoleFilter(value);
    }, []);
    const handleClearFilters = useCallback(() => {
        setQuery("");
        setRoleFilter("");
    }, []);

    const mergedCatalog = useMemo(
        () => mergeRoles(catalog, users),
        [catalog, users]
    );
    const filtered = useMemo(
        () => filterUsers(users, query, roleFilter),
        [query, roleFilter, users]
    );
    const superUserCount = users.filter((item) => item.superUser).length;
    const editingUser =
        editingId === null
            ? null
            : (users.find((item) => item.id === editingId) ?? null);
    const canRead = capabilities.canReadUsers;
    const readOnly =
        canRead &&
        !capabilities.canManageRoles &&
        !capabilities.canManageSuperUser;
    const initialLoading = listState === "loading" && users.length === 0;
    const showGate = !canRead || forbidden;
    const showInitialError =
        !showGate && listState === "error" && users.length === 0;
    const showContent = !showGate && !initialLoading && !showInitialError;

    return (
        <>
            <PageHead
                readOnly={readOnly}
                loading={retrying || (canRead && listState === "loading")}
                onRefresh={handleRefresh}
            />

            {showGate ? (
                <AccessGate retrying={retrying} onRetry={handleGateRetry} />
            ) : null}

            {showInitialError ? (
                <>
                    <Stats
                        userCount={0}
                        roleCount={0}
                        superUserCount={0}
                        loading
                    />
                    <ErrorPanel onRetry={handleErrorRetry} />
                </>
            ) : null}

            {!showGate && initialLoading ? (
                <>
                    <Stats
                        userCount={0}
                        roleCount={0}
                        superUserCount={0}
                        loading
                    />
                    <LoadingPanel />
                </>
            ) : null}

            {showContent ? (
                <>
                    <Stats
                        userCount={users.length}
                        roleCount={mergedCatalog.length}
                        superUserCount={superUserCount}
                        loading={false}
                    />
                    {listState === "error" ? (
                        <p className="um-list-error" role="alert">
                            请求 API 失败，请稍后重试。
                        </p>
                    ) : null}
                    <UserToolbar
                        query={query}
                        roleFilter={roleFilter}
                        roles={mergedCatalog}
                        count={filtered.length}
                        onQueryChange={handleQueryChange}
                        onRoleFilterChange={handleRoleFilterChange}
                    />
                    {filtered.length === 0 ? (
                        <EmptyState
                            hasUsers={users.length > 0}
                            onClear={handleClearFilters}
                        />
                    ) : (
                        <UserTable
                            users={filtered}
                            currentUserId={user?.id ?? ""}
                            readOnly={readOnly}
                            onEdit={handleEdit}
                        />
                    )}
                </>
            ) : null}

            {editingUser !== null && !showGate ? (
                <UserEditorModal
                    key={editingUser.id}
                    user={editingUser}
                    currentUserId={user?.id ?? ""}
                    roleCatalog={mergedCatalog}
                    capabilities={capabilities}
                    superUserCount={superUserCount}
                    onClose={handleCloseEditor}
                    onUpdated={handleUpdated}
                    onReload={handleReload}
                    onRefreshSession={reloadSession}
                />
            ) : null}
        </>
    );
}
