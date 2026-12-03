import { useCallback, useState } from "react";
import { NavLink, Outlet } from "react-router";
import type { NavLinkRenderProps } from "react-router";

import { useAuth } from "@/auth/useAuth";

function navLinkClassName({ isActive }: NavLinkRenderProps): string {
    return isActive
        ? "site-nav__link site-nav__link--active"
        : "site-nav__link";
}

export function AppLayout() {
    const { user, token, roles, logout, revoke } = useAuth();
    const [revoking, setRevoking] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);

    const handleRevoke = useCallback(async () => {
        setRevoking(true);
        setActionError(null);
        try {
            await revoke();
        } catch {
            setActionError("吊销失败，请重试");
        } finally {
            setRevoking(false);
        }
    }, [revoke]);

    const handleRevokeClick = useCallback(() => {
        void handleRevoke();
    }, [handleRevoke]);

    if (user === null) {
        return null;
    }

    const roleLabel = roles.length === 0 ? "无角色" : roles.join(" · ");
    const tokenTitle =
        token === null
            ? undefined
            : `Token ${token.hint} · 过期 ${token.expiresAt ?? "永久"}`;

    return (
        <div className="shell">
            <header className="site-header">
                <NavLink to="/" className="brand">
                    <span className="brand__mark" aria-hidden="true" />
                    <span className="brand__text">
                        <span className="brand__name">Nokoribi</span>
                        <span className="brand__sub">残り火 / console</span>
                    </span>
                </NavLink>

                <div className="site-header__side">
                    <nav className="site-nav" aria-label="主导航">
                        <NavLink to="/" end className={navLinkClassName}>
                            概览
                        </NavLink>
                        <span className="site-nav__soon">插件 · 规划中</span>
                        <span className="site-nav__soon">设置 · 规划中</span>
                    </nav>

                    <div className="account">
                        <div className="account__identity">
                            <span
                                className="account__openid"
                                title={tokenTitle}
                            >
                                {user.openidHint}
                            </span>
                            <span className="account__roles">
                                {user.superUser ? (
                                    <span
                                        className="account__super"
                                        title="跳过所有权限校验"
                                    >
                                        super
                                    </span>
                                ) : undefined}
                                {roleLabel}
                            </span>
                        </div>
                        <div className="account__actions">
                            <button
                                type="button"
                                className="text-button"
                                onClick={logout}
                            >
                                退出
                            </button>
                            <button
                                type="button"
                                className="text-button text-button--muted"
                                onClick={handleRevokeClick}
                                disabled={revoking}
                            >
                                {revoking ? "吊销中…" : "吊销 Token"}
                            </button>
                        </div>
                        {actionError === null ? undefined : (
                            <span className="account__error" role="alert">
                                {actionError}
                            </span>
                        )}
                    </div>
                </div>
            </header>

            <main className="site-main">
                <Outlet />
            </main>

            <footer className="site-footer">
                <span>Nokoribi Bot</span>
                <span className="site-footer__sep" aria-hidden="true">
                    /
                </span>
                <span>Hono × Vite × React Router</span>
                <span className="site-footer__mono">control plane</span>
            </footer>
        </div>
    );
}
