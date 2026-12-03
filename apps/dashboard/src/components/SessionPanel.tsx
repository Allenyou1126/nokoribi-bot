import type { AuthTokenInfo, AuthUser } from "@/lib/api";
import { formatExpiry } from "@/lib/format";

type SessionPanelProps = {
    readonly user: AuthUser | null;
    readonly token: AuthTokenInfo | null;
};

export function SessionPanel({ user, token }: SessionPanelProps) {
    return (
        <section className="panel session-panel">
            <div className="panel__head">
                <h2 className="panel__title">当前会话</h2>
                <span className="pill pill--primary">
                    {user?.superUser ? "超级用户" : "已登录"}
                </span>
            </div>
            <div className="panel__body session-grid">
                <div className="session-item">
                    <span className="session-label">用户</span>
                    <span className="session-value">
                        {user?.openidHint ?? "—"}
                    </span>
                </div>
                <div className="session-item">
                    <span className="session-label">Token</span>
                    <span className="session-value">{token?.hint ?? "—"}</span>
                </div>
                <div className="session-item">
                    <span className="session-label">过期</span>
                    <span className="session-value">
                        {formatExpiry(token?.expiresAt ?? null)}
                    </span>
                </div>
            </div>
        </section>
    );
}
