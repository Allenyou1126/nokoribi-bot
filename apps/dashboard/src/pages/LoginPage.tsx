import { ArrowRight, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";

import { useAuth } from "@/auth/useAuth";
import { AuthLoading } from "@/components/AuthLoading";
import { ThemeSwitch } from "@/components/ThemeSwitch";
import { useHealth } from "@/hooks/useHealth";
import type { HealthState } from "@/hooks/useHealth";
import { ApiError } from "@/lib/api";

import "@/styles/login.css";

type LoginLocationState = {
    from?: {
        pathname?: string;
        search?: string;
        hash?: string;
    };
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

function healthLabel(status: HealthState["status"]): string {
    if (status === "online") {
        return "API 在线";
    }
    if (status === "loading") {
        return "检测中";
    }
    return "API 离线";
}

function healthDotClass(status: HealthState["status"]): string {
    if (status === "online") {
        return "status-dot status-dot--online status-dot--sm";
    }
    if (status === "loading") {
        return "status-dot status-dot--loading status-dot--sm";
    }
    return "status-dot status-dot--offline status-dot--sm";
}

function healthPillClass(status: HealthState["status"]): string {
    if (status === "online") {
        return "pill pill--success";
    }
    if (status === "loading") {
        return "pill pill--primary";
    }
    return "pill pill--danger";
}

function LoginBrand() {
    return (
        <section className="login__brand" aria-labelledby="login-brand-title">
            <img
                className="login__watermark"
                src="/fox-mark.svg"
                alt=""
                aria-hidden="true"
            />

            <Link className="brand" to="/" aria-label="Nokoribi">
                <img
                    className="brand__mark"
                    src="/fox-mark.svg"
                    alt=""
                    width="38"
                    height="38"
                />
                <span>
                    <span className="brand__name">Nokoribi</span>
                    <span className="brand__sub">Bot Console</span>
                </span>
            </Link>

            <div className="login__statement">
                <h1 id="login-brand-title">
                    连接你的
                    <br />
                    <em>Bot 控制面。</em>
                </h1>
                <p>
                    插件、群组与运行状态，都在同一个信号里。Token
                    只显示一次，请妥善保管。
                </p>
            </div>
        </section>
    );
}

type LoginFormProps = {
    readonly token: string;
    readonly visible: boolean;
    readonly errorMessage: string | null;
    readonly submitting: boolean;
    readonly healthState: HealthState;
    readonly onTokenChange: (event: ChangeEvent<HTMLInputElement>) => void;
    readonly onToggleVisible: () => void;
    readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
};

function LoginForm({
    token,
    visible,
    errorMessage,
    submitting,
    healthState,
    onTokenChange,
    onToggleVisible,
    onSubmit,
}: LoginFormProps) {
    return (
        <section className="login__form-side" aria-labelledby="login-title">
            <div className="login__form-wrap">
                <div className="login__form-top">
                    <ThemeSwitch />
                </div>

                <div className="login__card">
                    <div className="login__card-head">
                        <h2 id="login-title">登录控制台</h2>
                        <span className={healthPillClass(healthState.status)}>
                            <span
                                className={healthDotClass(healthState.status)}
                                aria-hidden="true"
                            />
                            {healthLabel(healthState.status)}
                        </span>
                    </div>

                    <p className="login__lede">
                        在 QQ 私聊 Bot，发送 <code>/token</code> 获取 API
                        Token。Token 只显示一次。
                    </p>

                    <form className="form" onSubmit={onSubmit}>
                        <label className="form__label" htmlFor="token-input">
                            API Token
                        </label>
                        <div className="input-row">
                            <input
                                id="token-input"
                                className="input"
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
                                className="btn btn--secondary"
                                type="button"
                                aria-pressed={visible}
                                aria-label={
                                    visible ? "隐藏 Token" : "显示 Token"
                                }
                                onClick={onToggleVisible}
                            >
                                {visible ? (
                                    <EyeOff size={15} strokeWidth={1.8} />
                                ) : (
                                    <Eye size={15} strokeWidth={1.8} />
                                )}
                                {visible ? "隐藏" : "显示"}
                            </button>
                        </div>

                        {errorMessage === null ? undefined : (
                            <p className="form__error" role="alert">
                                {errorMessage}
                            </p>
                        )}

                        <p className="form__hint">
                            第一个登录的用户会自动成为超级用户。
                        </p>

                        <button
                            className="btn btn--primary form__submit"
                            type="submit"
                            disabled={submitting || token.trim() === ""}
                        >
                            {submitting ? "验证中…" : "登录控制台"}
                            <ArrowRight size={15} strokeWidth={1.8} />
                        </button>
                    </form>

                    <div className="login__secure">
                        <ShieldCheck size={13} strokeWidth={1.8} />
                        Token 仅保存在本机 localStorage
                    </div>

                    <p className="login__note">
                        Token 泄露或丢失时，在 QQ 私聊发送
                        <code>/token new</code> 重签。控制台不会把 Token
                        上传到第三方。
                    </p>
                </div>
            </div>
        </section>
    );
}

// oxlint-disable-next-line max-statements -- 登录页集中管理表单、健康状态与跳转，拆分会增加跨组件传参
export function LoginPage() {
    const { status, login } = useAuth();
    const { state: healthState } = useHealth();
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
        return <AuthLoading />;
    }

    return (
        <main className="login">
            <LoginBrand />
            <LoginForm
                token={token}
                visible={visible}
                errorMessage={errorMessage}
                submitting={submitting}
                healthState={healthState}
                onTokenChange={handleTokenChange}
                onToggleVisible={handleToggleVisible}
                onSubmit={handleSubmit}
            />
        </main>
    );
}
