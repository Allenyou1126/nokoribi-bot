import { useMemo } from "react";
import { Navigate, Outlet, useLocation } from "react-router";

import { useAuth } from "@/auth/useAuth";

export function RequireAuth() {
    const { status } = useAuth();
    const location = useLocation();
    const loginState = useMemo(() => ({ from: location }), [location]);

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

    if (status === "anonymous") {
        return <Navigate to="/login" state={loginState} replace />;
    }

    return <Outlet />;
}
