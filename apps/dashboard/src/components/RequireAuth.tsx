import { useMemo } from "react";
import { Navigate, Outlet, useLocation } from "react-router";

import { useAuth } from "@/auth/useAuth";
import { AuthLoading } from "@/components/AuthLoading";

export function RequireAuth() {
    const { status } = useAuth();
    const location = useLocation();
    const loginState = useMemo(() => ({ from: location }), [location]);

    if (status === "loading") {
        return <AuthLoading />;
    }

    if (status === "anonymous") {
        return <Navigate to="/login" state={loginState} replace />;
    }

    return <Outlet />;
}
