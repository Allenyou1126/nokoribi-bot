/* oxlint-disable jsx-a11y/control-has-associated-label -- 表格数据单元格不是表单控件 */
import { Ellipsis } from "lucide-react";
import { useCallback } from "react";

import type { AuthTokenInfo, AuthUserSummary } from "@/lib/api";
import { formatDate, formatRelativeTime } from "@/lib/format";

type UserTableProps = {
    readonly users: readonly AuthUserSummary[];
    readonly currentUserId: string;
    readonly readOnly: boolean;
    readonly onEdit: (user: AuthUserSummary) => void;
};

function initials(hint: string): string {
    return hint.replace("…", "").slice(0, 2).toUpperCase();
}

function roleSummary(user: AuthUserSummary): string {
    if (user.superUser) {
        return "超级用户";
    }
    if (user.roles.length === 0) {
        return "无角色";
    }
    return `${user.roles.length} 个角色`;
}

function isTokenExpired(token: AuthTokenInfo): boolean {
    return (
        token.expiresAt !== null && Date.parse(token.expiresAt) <= Date.now()
    );
}

function tokenLabel(token: AuthTokenInfo | null): {
    hint: string;
    meta: string;
    danger: boolean;
} {
    if (token === null) {
        return { hint: "—", meta: "未签发", danger: false };
    }
    if (token.expiresAt === null) {
        return { hint: token.hint, meta: "永久", danger: false };
    }
    if (isTokenExpired(token)) {
        return { hint: token.hint, meta: "已过期", danger: true };
    }
    return {
        hint: token.hint,
        meta: `有效至 ${formatDate(token.expiresAt)}`,
        danger: false,
    };
}

function lastUsedLabel(token: AuthTokenInfo | null): string {
    if (token === null || token.lastUsedAt === null) {
        return "从未使用";
    }
    return formatRelativeTime(token.lastUsedAt);
}

function RoleChips({ user }: { readonly user: AuthUserSummary }) {
    const visible = user.roles.slice(0, 4);
    const rest = user.roles.length - visible.length;

    return (
        <div className="chip-list">
            {user.superUser ? (
                <span className="pill pill--accent">超级用户</span>
            ) : null}
            {visible.map((role) => (
                <span className="pill" key={role} title={role}>
                    {role}
                </span>
            ))}
            {rest > 0 ? (
                <span
                    className="pill um-more"
                    title={user.roles.slice(4).join(", ")}
                >
                    +{rest}
                </span>
            ) : null}
            {!user.superUser && user.roles.length === 0 ? (
                <span className="um-muted">无角色</span>
            ) : null}
        </div>
    );
}

function TokenCell({ token }: { readonly token: AuthTokenInfo | null }) {
    const label = tokenLabel(token);
    return (
        <div className="um-token">
            <span className="um-token__hint">{label.hint}</span>
            <span
                className={
                    label.danger
                        ? "um-token__meta um-token__meta--danger"
                        : "um-token__meta"
                }
            >
                {label.meta}
            </span>
        </div>
    );
}

function UserRow({
    user,
    currentUserId,
    readOnly,
    onEdit,
}: {
    readonly user: AuthUserSummary;
    readonly currentUserId: string;
    readonly readOnly: boolean;
    readonly onEdit: (user: AuthUserSummary) => void;
}) {
    const actionLabel = readOnly
        ? `查看 ${user.openidHint} 的角色与权限`
        : `编辑 ${user.openidHint} 的角色与权限`;
    const handleEdit = useCallback(() => {
        onEdit(user);
    }, [onEdit, user]);

    return (
        <tr>
            <td>
                <div className="user-cell">
                    <span className="avatar">{initials(user.openidHint)}</span>
                    <div>
                        <div className="user-cell__id">
                            {user.openidHint}
                            {user.id === currentUserId ? (
                                <span className="um-you">你</span>
                            ) : null}
                        </div>
                        <div className="user-cell__source">
                            {user.source} · {roleSummary(user)}
                        </div>
                    </div>
                </div>
            </td>
            <td>
                <RoleChips user={user} />
            </td>
            <td>
                <TokenCell token={user.token} />
            </td>
            <td className="table__muted">{lastUsedLabel(user.token)}</td>
            <td className="um-actions-cell">
                <button
                    className="icon-btn um-row-action"
                    type="button"
                    aria-label={actionLabel}
                    onClick={handleEdit}
                >
                    <Ellipsis size={16} strokeWidth={1.8} />
                </button>
            </td>
        </tr>
    );
}

export function UserTable({
    users,
    currentUserId,
    readOnly,
    onEdit,
}: UserTableProps) {
    return (
        <div className="panel table-wrap">
            <table className="table um-table" aria-label="用户列表">
                <thead>
                    <tr>
                        <th scope="col">用户</th>
                        <th scope="col">角色</th>
                        <th scope="col">Token</th>
                        <th scope="col">最近使用</th>
                        <th className="um-actions-col" scope="col">
                            操作
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {users.map((user) => (
                        <UserRow
                            key={user.id}
                            user={user}
                            currentUserId={currentUserId}
                            readOnly={readOnly}
                            onEdit={onEdit}
                        />
                    ))}
                </tbody>
            </table>
        </div>
    );
}
