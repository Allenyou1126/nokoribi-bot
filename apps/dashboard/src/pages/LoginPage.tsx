import { useCallback, useMemo, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";

import { useAuth } from "@/auth/useAuth";
import { ApiError } from "@/lib/api";

type LoginLocationState = {
    from?: {
        pathname?: string;
        search?: string;
        hash?: string;
    };
};

type LoginPanelProps = {
    readonly token: string;
    readonly visible: boolean;
    readonly errorMessage: string | null;
    readonly submitting: boolean;
    readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
    readonly onTokenChange: (event: ChangeEvent<HTMLInputElement>) => void;
    readonly onToggleVisible: () => void;
};

function resolveRedirect(state: unknown): string {
    if (typeof state !== "object" || state === null) {
        return "/";
    }
    const { from } = state as LoginLocationState;
    if (from?.pathname === undefined || !from.pathname.startsWith("/")) {
        return "/";
    }
    return `${from.pathname}${from.search ?? ""}${from.hash ?? ""}`;
}

function LoginPanel({
    token,
    visible,
    errorMessage,
    submitting,
    onSubmit,
    onTokenChange,
    onToggleVisible,
}: LoginPanelProps) {
    return (
        <section className="login__panel" aria-labelledby="login-title">
            <div className="login__brand">
                <span className="brand__mark" aria-hidden="true" />
                <span className="brand__text">
                    <span className="brand__name">Nokoribi</span>
                    <span className="brand__sub">残り火 / control plane</span>
                </span>
            </div>

            <p className="eyebrow">
                <span>01</span>
                Sign in with token
            </p>
            <h1 id="login-title">
                凭 Token，
                <br />
                <em>进入控制台。</em>
            </h1>
            <p className="login__lede">
                在 QQ 私聊 Bot，发送 <code>/token</code> 获取 API
                Token。Token 只显示一次，请妥善保管。
            </p>

            <form className="login__form" onSubmit={onSubmit}>
                <label className="login__label" htmlFor="auth-token">
                    API Token
                </label>
                <div className="login__input-row">
                    <input
                        id="auth-token"
                        className="login__input"
                        type={visible ? "text" : "password"}
                        value={token}
                        onChange={onTokenChange}
                        placeholder="nkb_..."
                        autoComplete="off"
                        autoCapitalize="off"
                        autoCorrect="off"
                        spellCheck={false}
                        disabled={submitting}
                    />
                    <button
                        type="button"
                        className="login__toggle"
                        onClick={onToggleVisible}
                        aria-pressed={visible}
                    >
                        {visible ? "隐藏" : "显示"}
                    </button>
                </div>

                {errorMessage === null ? undefined : (
                    <p className="login__error" role="alert">
                        {errorMessage}
                    </p>
                )}

                <button
                    type="submit"
                    className="button button--primary login__submit"
                    disabled={submitting || token.trim() === ""}
                >
                    {submitting ? "验证中…" : "登录"}
                </button>
            </form>

            <p className="login__hint">
                第一个登录的用户会自动成为 super user。Token 泄露或丢失时，在
                QQ 私聊发送 <code>/token new</code> 重签。
            </p>
        </section>
    );
}

// oxlint-disable-next-line max-statements -- 登录页的表单状态与提交逻辑集中在一个组件，拆分只会增加跨文件传参
export function LoginPage() {
    const { status, login } = useAuth();
    const location = useLocation();
    const navigate = useNavigate();
    const redirectTo = useMemo(
        () => resolveRedirect(location.state),
        [location.state]
    );

    const [token, setToken] = useState("");
    const [visible, setVisible] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    const handleSubmit = useCallback(
        async (event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            if (submitting || token.trim() === "") {
                return;
            }

            setErrorMessage(null);
            setSubmitting(true);
            try {
                await login(token);
                navigate(redirectTo, { replace: true });
            } catch (error) {
                setErrorMessage(
                    error instanceof ApiError
                        ? error.message
                        : "无法连接服务器，请稍后重试"
                );
            } finally {
                setSubmitting(false);
            }
        },
        [login, navigate, redirectTo, submitting, token]
    );

    const handleTokenChange = useCallback(
        (event: ChangeEvent<HTMLInputElement>) => {
            setToken(event.target.value);
        },
        []
    );

    const handleToggleVisible = useCallback(() => {
        setVisible((current) => !current);
    }, []);

    if (status === "authenticated") {
        return <Navigate to={redirectTo} replace />;
    }

    if (status === "loading") {
        return (
            <output className="auth-loading">
                <span
                    className="status-dot status-dot--loading"
                    aria-hidden="true"
                />
                正在恢复会话…
            </output>
        );
    }

    return (
        <main className="login">
            <LoginPanel
                token={token}
                visible={visible}
                errorMessage={errorMessage}
                submitting={submitting}
                onSubmit={handleSubmit}
                onTokenChange={handleTokenChange}
                onToggleVisible={handleToggleVisible}
            />
        </main>
    );
}
