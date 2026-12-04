/* oxlint-disable max-lines -- 弹窗集中管理用户信息、SuperUser 与角色编辑状态，拆分会重复传递草稿和请求状态 */
import { Modal } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { CircleAlert, ShieldCheck } from "lucide-react";
import { useCallback, useState } from "react";
import type { ReactNode } from "react";

import type { UserCapabilities } from "@/auth/permissions";
import { SaveBar } from "@/components/ui/SaveBar";
import { ApiError } from "@/lib/api";
import type { AuthTokenInfo, AuthUserSummary } from "@/lib/api";
import { formatDate, formatRelativeTime } from "@/lib/format";
import { updateUserRoles, updateUserSuperUser } from "@/lib/users-api";

import { RoleEditor } from "./RoleEditor";

const MODAL_CLASSES = {
    content: "app-modal",
    header: "app-modal__header",
    title: "app-modal__title",
    body: "app-modal__body",
    close: "app-modal__close",
} as const;

const CLOSE_BUTTON_PROPS = {
    "aria-label": "关闭",
} as const;

type UserEditorModalProps = {
    readonly user: AuthUserSummary;
    readonly currentUserId: string;
    readonly roleCatalog: readonly string[];
    readonly capabilities: UserCapabilities;
    readonly superUserCount: number;
    readonly onClose: () => void;
    readonly onUpdated: (user: AuthUserSummary) => void;
    readonly onReload: () => void;
    readonly onRefreshSession: () => Promise<void>;
};

function sameRoles(a: readonly string[], b: readonly string[]): boolean {
    if (a.length !== b.length) {
        return false;
    }
    return a.every((role) => b.includes(role));
}

function initials(hint: string): string {
    return hint.replace("…", "").slice(0, 2).toUpperCase();
}

function actionErrorMessage(error: unknown, fallback: string): string {
    if (error instanceof ApiError) {
        if (error.status === 409) {
            return "不能取消最后一个超级用户。";
        }
        if (error.status === 403) {
            return "没有权限执行此操作，权限可能已被移除。";
        }
        if (error.status === 404) {
            return "用户不存在，列表已刷新。";
        }
        if (error.status === 400) {
            return "角色名不合法。";
        }
        return error.message;
    }
    return fallback;
}

function expiryLabel(token: AuthTokenInfo | null): {
    text: string;
    danger: boolean;
} {
    if (token === null) {
        return { text: "—", danger: false };
    }
    if (token.expiresAt === null) {
        return { text: "永久", danger: false };
    }
    if (Date.parse(token.expiresAt) <= Date.now()) {
        return { text: "已过期", danger: true };
    }
    return { text: formatDate(token.expiresAt), danger: false };
}

function lastUsedLabel(token: AuthTokenInfo | null): string {
    if (token === null || token.lastUsedAt === null) {
        return "从未使用";
    }
    return formatRelativeTime(token.lastUsedAt);
}

function footerNoteFor(canManageRoles: boolean, readOnly: boolean): string {
    if (canManageRoles) {
        return "保存会替换该用户的角色列表。";
    }
    if (readOnly) {
        return "只读模式";
    }
    return "没有修改角色的权限";
}

function MetaItem({
    label,
    value,
    mono = false,
    danger = false,
}: {
    readonly label: string;
    readonly value: string;
    readonly mono?: boolean;
    readonly danger?: boolean;
}) {
    const className = [
        "um-meta__value",
        mono ? "um-meta__value--mono" : "",
        danger ? "um-meta__value--danger" : "",
    ]
        .filter((item) => item !== "")
        .join(" ");
    return (
        <div>
            <div className="um-meta__label">{label}</div>
            <div className={className}>{value}</div>
        </div>
    );
}

// oxlint-disable-next-line max-lines-per-function, max-statements -- 弹窗集中管理角色草稿、SuperUser 操作与关闭确认
export function UserEditorModal({
    user,
    currentUserId,
    roleCatalog,
    capabilities,
    superUserCount,
    onClose,
    onUpdated,
    onReload,
    onRefreshSession,
}: UserEditorModalProps) {
    const [draftRoles, setDraftRoles] = useState<string[]>([...user.roles]);
    const [savingRoles, setSavingRoles] = useState(false);
    const [savingSuper, setSavingSuper] = useState(false);
    const [confirmRemoveSuper, setConfirmRemoveSuper] = useState(false);
    const [discardPrompt, setDiscardPrompt] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);

    const isSelf = user.id === currentUserId;
    const readOnly =
        !capabilities.canManageRoles && !capabilities.canManageSuperUser;
    const dirty = !sameRoles(draftRoles, user.roles);
    const busy = savingRoles || savingSuper;
    const lastSuperUser = user.superUser && superUserCount <= 1;
    const expiry = expiryLabel(user.token);

    const handleRolesChange = useCallback((next: string[]) => {
        setDraftRoles(next);
        setActionError(null);
        setDiscardPrompt(false);
    }, []);

    const handleClose = useCallback(() => {
        if (busy) {
            return;
        }
        if (dirty && !discardPrompt) {
            setDiscardPrompt(true);
            return;
        }
        onClose();
    }, [busy, dirty, discardPrompt, onClose]);

    // oxlint-disable-next-line max-statements -- 保存角色集中处理请求、会话刷新与 403/404 恢复
    const saveRoles = useCallback(async () => {
        if (!capabilities.canManageRoles || !dirty || busy) {
            return;
        }
        setSavingRoles(true);
        setActionError(null);
        try {
            const updated = await updateUserRoles(user.id, draftRoles);
            onUpdated(updated);
            notifications.show({
                title: "角色已保存",
                message: "新的角色已经生效。",
                color: "teal",
            });
            setDiscardPrompt(false);
            if (isSelf) {
                onClose();
            }
        } catch (error) {
            setActionError(actionErrorMessage(error, "无法保存角色"));
            if (error instanceof ApiError) {
                if (error.status === 403) {
                    void onRefreshSession().catch(() => null);
                }
                if (error.status === 404) {
                    onReload();
                    onClose();
                }
            }
        } finally {
            setSavingRoles(false);
        }
    }, [
        capabilities.canManageRoles,
        dirty,
        draftRoles,
        isSelf,
        onClose,
        onRefreshSession,
        onReload,
        onUpdated,
        busy,
        user.id,
    ]);

    const changeSuperUser = useCallback(
        // oxlint-disable-next-line max-statements -- SuperUser 变更集中处理确认、请求与 403/404/409 恢复
        async (next: boolean) => {
            if (!capabilities.canManageSuperUser || busy) {
                return;
            }
            setSavingSuper(true);
            setActionError(null);
            setConfirmRemoveSuper(false);
            try {
                const updated = await updateUserSuperUser(user.id, next);
                onUpdated(updated);
                notifications.show({
                    title: next ? "已设为超级用户" : "已取消超级用户",
                    message: next
                        ? "该用户现在可以跳过角色与群权限检查。"
                        : "该用户已恢复角色与群权限检查。",
                    color: "teal",
                });
                if (isSelf && !dirty) {
                    onClose();
                }
            } catch (error) {
                setActionError(actionErrorMessage(error, "无法更新超级用户"));
                if (error instanceof ApiError) {
                    if (error.status === 403) {
                        void onRefreshSession().catch(() => null);
                    }
                    if (error.status === 404 || error.status === 409) {
                        onReload();
                    }
                    if (error.status === 404) {
                        onClose();
                    }
                }
            } finally {
                setSavingSuper(false);
            }
        },
        [
            capabilities.canManageSuperUser,
            isSelf,
            onClose,
            onRefreshSession,
            onReload,
            onUpdated,
            busy,
            dirty,
            user.id,
        ]
    );

    const title = readOnly ? "用户详情" : "编辑用户";
    const footerNote = footerNoteFor(capabilities.canManageRoles, readOnly);

    const handleCancelRemoveSuper = useCallback(() => {
        setConfirmRemoveSuper(false);
    }, []);
    const handleConfirmRemoveSuper = useCallback(() => {
        void changeSuperUser(false);
    }, [changeSuperUser]);
    const handleRequestRemoveSuper = useCallback(() => {
        setConfirmRemoveSuper(true);
    }, []);
    const handleRequestAddSuper = useCallback(() => {
        void changeSuperUser(true);
    }, [changeSuperUser]);
    const handleContinueEditing = useCallback(() => {
        setDiscardPrompt(false);
    }, []);
    const handleSaveRoles = useCallback(() => {
        void saveRoles();
    }, [saveRoles]);

    let superAction: ReactNode = null;
    if (capabilities.canManageSuperUser) {
        superAction = user.superUser ? (
            <button
                className="btn btn--danger"
                type="button"
                onClick={handleRequestRemoveSuper}
                disabled={lastSuperUser || busy}
            >
                取消超级用户
            </button>
        ) : (
            <button
                className="btn btn--secondary"
                type="button"
                onClick={handleRequestAddSuper}
                disabled={busy}
            >
                设为超级用户
            </button>
        );
    }

    return (
        <Modal
            opened
            onClose={handleClose}
            title={title}
            centered
            size="lg"
            classNames={MODAL_CLASSES}
            closeButtonProps={CLOSE_BUTTON_PROPS}
            closeOnClickOutside={!busy}
            closeOnEscape={!busy}
            withCloseButton={!busy}
        >
            <div className="um-editor">
                <p className="um-modal__sub um-editor__sub">
                    {readOnly ? "只读模式" : "修改会立即生效"}
                </p>
                <div className="um-user-head">
                    <span className="um-user-avatar">
                        {initials(user.openidHint)}
                    </span>
                    <div className="um-user-body">
                        <div className="um-user-name">
                            {user.openidHint}
                            {isSelf ? <span className="um-you">你</span> : null}
                        </div>
                        <div className="um-user-meta">
                            {user.appId} · {user.source} · 加入于{" "}
                            {formatDate(user.createdAt)} · 更新于{" "}
                            {formatDate(user.updatedAt)}
                        </div>
                    </div>
                </div>

                <div className="um-meta-grid">
                    <MetaItem
                        label="Token"
                        value={user.token?.hint ?? "未签发"}
                        mono
                    />
                    <MetaItem
                        label="创建"
                        value={
                            user.token === null
                                ? "—"
                                : formatDate(user.token.createdAt)
                        }
                        mono
                    />
                    <MetaItem
                        label="有效期"
                        value={expiry.text}
                        mono
                        danger={expiry.danger}
                    />
                    <MetaItem
                        label="最近使用"
                        value={lastUsedLabel(user.token)}
                    />
                </div>

                <section className="um-section">
                    <div className="um-section__head">
                        <h3 className="um-section__title">超级用户</h3>
                        <span className="um-section__hint">
                            {capabilities.canManageSuperUser
                                ? "即时生效"
                                : "只读"}
                        </span>
                    </div>
                    <div className="um-super">
                        <span className="um-super__icon">
                            <ShieldCheck size={17} strokeWidth={1.8} />
                        </span>
                        <div className="um-super__body">
                            <div className="um-super__title">
                                当前状态{" "}
                                {user.superUser ? (
                                    <span className="pill pill--accent">
                                        已启用
                                    </span>
                                ) : (
                                    <span className="pill">未启用</span>
                                )}
                            </div>
                            <div className="um-super__meta">
                                {user.superUser
                                    ? "取消后立即生效。"
                                    : "开启后立即生效。"}
                            </div>
                            {lastSuperUser ? (
                                <p className="note note--warn um-note">
                                    <CircleAlert size={12} strokeWidth={1.8} />
                                    系统至少保留一个超级用户。
                                </p>
                            ) : null}
                        </div>
                        <div className="um-super__action">{superAction}</div>
                    </div>
                    {confirmRemoveSuper ? (
                        <div className="um-inline-confirm" role="alert">
                            <p>确认取消该用户的超级用户？</p>
                            <div className="um-inline-confirm__actions">
                                <button
                                    className="btn btn--ghost"
                                    type="button"
                                    onClick={handleCancelRemoveSuper}
                                    disabled={busy}
                                >
                                    返回
                                </button>
                                <button
                                    className="btn btn--danger"
                                    type="button"
                                    onClick={handleConfirmRemoveSuper}
                                    disabled={busy}
                                >
                                    {savingSuper ? "处理中…" : "确认取消"}
                                </button>
                            </div>
                        </div>
                    ) : null}
                </section>

                <RoleEditor
                    roles={draftRoles}
                    catalog={roleCatalog}
                    editable={capabilities.canManageRoles}
                    disabled={busy}
                    isSelf={isSelf}
                    onChange={handleRolesChange}
                />

                {actionError === null ? null : (
                    <div
                        className="notice notice--danger um-error-bar"
                        role="alert"
                    >
                        {actionError}
                    </div>
                )}

                {discardPrompt ? (
                    <div className="notice notice--warn um-dirty" role="alert">
                        <span>有未保存的角色修改。</span>
                        <div className="um-dirty__actions">
                            <button
                                className="btn btn--ghost"
                                type="button"
                                onClick={handleContinueEditing}
                                disabled={busy}
                            >
                                继续编辑
                            </button>
                            <button
                                className="btn btn--danger"
                                type="button"
                                onClick={onClose}
                                disabled={busy}
                            >
                                放弃修改
                            </button>
                        </div>
                    </div>
                ) : null}

                <SaveBar className="um-editor__footer" note={footerNote}>
                    {capabilities.canManageRoles ? (
                        <>
                            <button
                                className="btn btn--secondary"
                                type="button"
                                onClick={handleClose}
                                disabled={busy}
                            >
                                取消
                            </button>
                            <button
                                className="btn btn--primary"
                                type="button"
                                onClick={handleSaveRoles}
                                disabled={!dirty || busy}
                            >
                                {savingRoles ? "保存中…" : "保存角色"}
                            </button>
                        </>
                    ) : (
                        <button
                            className="btn btn--secondary"
                            type="button"
                            onClick={handleClose}
                            disabled={busy}
                        >
                            关闭
                        </button>
                    )}
                </SaveBar>
            </div>
        </Modal>
    );
}
