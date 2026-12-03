import { Menu, Modal } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { Key, LogOut, Ellipsis } from "lucide-react";
import { useCallback, useState } from "react";

import { useAuth } from "@/auth/useAuth";
import { formatExpiry } from "@/lib/format";

const revokeIcon = <Key size={15} strokeWidth={1.8} />;
const logoutIcon = <LogOut size={15} strokeWidth={1.8} />;
const modalClassNames = {
    content: "app-modal",
    header: "app-modal__header",
    title: "app-modal__title",
    body: "app-modal__body",
    close: "app-modal__close",
};

export function ProfileMenu() {
    const { user, token, logout, revoke } = useAuth();
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [revoking, setRevoking] = useState(false);
    const [revokeError, setRevokeError] = useState<string | null>(null);

    const handleRevoke = useCallback(async () => {
        setRevoking(true);
        setRevokeError(null);
        try {
            await revoke();
            notifications.show({
                title: "Token 已吊销",
                message: "请重新登录控制台。",
                color: "teal",
            });
        } catch {
            setRevokeError("吊销失败，请重试");
        } finally {
            setRevoking(false);
        }
    }, [revoke]);

    const handleRevokeClick = useCallback(() => {
        setConfirmOpen(true);
    }, []);

    const handleConfirmRevoke = useCallback(() => {
        void handleRevoke();
    }, [handleRevoke]);

    const handleCloseConfirm = useCallback(() => {
        if (!revoking) {
            setConfirmOpen(false);
            setRevokeError(null);
        }
    }, [revoking]);

    if (user === null) {
        return null;
    }

    return (
        <>
            <Menu position="top-end" withinPortal>
                <Menu.Target>
                    <button
                        className="rail__profile-action"
                        type="button"
                        aria-label="账户菜单"
                    >
                        <Ellipsis size={15} strokeWidth={1.8} />
                    </button>
                </Menu.Target>
                <Menu.Dropdown className="app-menu">
                    <Menu.Label className="app-menu__label">
                        当前会话
                    </Menu.Label>
                    <div className="app-menu__meta">
                        {user.openidHint}
                        <br />
                        Token {token?.hint ?? "—"} ·{" "}
                        {formatExpiry(token?.expiresAt ?? null)}
                    </div>
                    <Menu.Item
                        className="app-menu__item app-menu__item--danger"
                        leftSection={revokeIcon}
                        onClick={handleRevokeClick}
                    >
                        吊销 Token
                    </Menu.Item>
                    <Menu.Divider className="app-menu__divider" />
                    <Menu.Item
                        className="app-menu__item"
                        leftSection={logoutIcon}
                        onClick={logout}
                    >
                        退出登录
                    </Menu.Item>
                </Menu.Dropdown>
            </Menu>

            <Modal
                opened={confirmOpen}
                onClose={handleCloseConfirm}
                title="吊销 Token"
                centered
                closeOnClickOutside={!revoking}
                closeOnEscape={!revoking}
                withCloseButton={!revoking}
                classNames={modalClassNames}
            >
                <p className="app-modal__text">
                    吊销后当前 Token
                    立即失效，需要重新登录。这个操作不会影响你在 QQ 中的身份。
                </p>
                {revokeError === null ? undefined : (
                    <p className="app-modal__error" role="alert">
                        {revokeError}
                    </p>
                )}
                <div className="app-modal__actions">
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={handleCloseConfirm}
                        disabled={revoking}
                    >
                        取消
                    </button>
                    <button
                        className="btn btn--danger"
                        type="button"
                        onClick={handleConfirmRevoke}
                        disabled={revoking}
                    >
                        {revoking ? "吊销中…" : "确认吊销"}
                    </button>
                </div>
            </Modal>
        </>
    );
}
