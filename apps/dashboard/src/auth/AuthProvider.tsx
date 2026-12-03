import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import {
    AUTH_TOKEN_STORAGE_KEY,
    ApiError,
    clearStoredToken,
    getStoredToken,
    loginWithToken,
    normalizeTokenInput,
    restoreSession,
    revokeCurrentToken,
    storeToken,
} from "@/lib/api";
import type { AuthSession } from "@/lib/api";

import { AuthContext } from "./context";
import type { AuthContextValue, AuthState } from "./context";

type AuthProviderProps = {
    readonly children: ReactNode;
};

export function AuthProvider({ children }: AuthProviderProps) {
    const [state, setState] = useState<AuthState>({ status: "loading" });

    const applySession = useCallback((session: AuthSession) => {
        setState({ status: "authenticated", session });
    }, []);

    const applyAnonymous = useCallback(() => {
        setState({ status: "anonymous" });
    }, []);

    const reloadSession = useCallback(async () => {
        const token = getStoredToken();
        if (token === null) {
            applyAnonymous();
            throw new Error("Token missing");
        }
        try {
            const session = await restoreSession(token);
            applySession(session);
        } catch (error) {
            if (error instanceof ApiError && error.status === 401) {
                clearStoredToken();
                applyAnonymous();
            }
            throw error;
        }
    }, [applyAnonymous, applySession]);

    const refresh = useCallback(async () => {
        try {
            await reloadSession();
        } catch {
            clearStoredToken();
            applyAnonymous();
        }
    }, [applyAnonymous, reloadSession]);

    const login = useCallback(
        async (token: string) => {
            const normalized = normalizeTokenInput(token);
            const session = await loginWithToken(normalized);
            storeToken(normalized);
            applySession(session);
        },
        [applySession]
    );

    const logout = useCallback(() => {
        clearStoredToken();
        applyAnonymous();
    }, [applyAnonymous]);

    const revoke = useCallback(async () => {
        await revokeCurrentToken();
        applyAnonymous();
    }, [applyAnonymous]);

    useEffect(() => {
        // oxlint-disable-next-line react/set-state-in-effect -- 首屏必须从 localStorage 恢复会话，状态更新发生在异步校验之后
        void refresh();
    }, [refresh]);

    useEffect(() => {
        function handleStorage(event: StorageEvent): void {
            if (event.key === AUTH_TOKEN_STORAGE_KEY) {
                void refresh();
            }
        }
        function handleUnauthorized(): void {
            clearStoredToken();
            applyAnonymous();
        }

        globalThis.addEventListener("storage", handleStorage);
        globalThis.addEventListener(
            "nokoribi:unauthorized",
            handleUnauthorized
        );
        return () => {
            globalThis.removeEventListener("storage", handleStorage);
            globalThis.removeEventListener(
                "nokoribi:unauthorized",
                handleUnauthorized
            );
        };
    }, [applyAnonymous, refresh]);

    const value = useMemo<AuthContextValue>(() => {
        if (state.status === "authenticated") {
            return {
                status: "authenticated",
                user: state.session.user,
                token: state.session.token,
                roles: state.session.user.roles,
                login,
                logout,
                revoke,
                refresh,
                reloadSession,
            };
        }
        return {
            status: state.status,
            user: null,
            token: null,
            roles: [],
            login,
            logout,
            revoke,
            refresh,
            reloadSession,
        };
    }, [login, logout, refresh, reloadSession, revoke, state]);

    return (
        <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
    );
}
