import { createContext } from "react";

import type { AuthSession, AuthTokenInfo, AuthUser } from "@/lib/api";

export type AuthStatus = "loading" | "anonymous" | "authenticated";

export type AuthContextValue = {
    readonly status: AuthStatus;
    readonly user: AuthUser | null;
    readonly token: AuthTokenInfo | null;
    readonly roles: readonly string[];
    readonly login: (token: string) => Promise<void>;
    readonly logout: () => void;
    readonly revoke: () => Promise<void>;
    readonly refresh: () => Promise<void>;
    readonly reloadSession: () => Promise<void>;
};

export type AuthState =
    | { readonly status: "loading" }
    | { readonly status: "anonymous" }
    | { readonly status: "authenticated"; readonly session: AuthSession };

export const AuthContext = createContext<AuthContextValue | null>(null);
