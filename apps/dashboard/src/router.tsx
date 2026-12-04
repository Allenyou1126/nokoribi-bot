import type { ComponentType } from "react";
import { createBrowserRouter } from "react-router";

import { AuthLoading } from "@/components/AuthLoading";
import { RequireAuth } from "@/components/RequireAuth";
import { AppLayout } from "@/layouts/AppLayout";

function RouteLoading() {
    return <AuthLoading text="正在加载…" />;
}

function lazyPage<Name extends string>(
    load: () => Promise<Record<Name, ComponentType>>,
    name: Name
) {
    return async () => {
        const module = await load();
        return { Component: module[name] };
    };
}

export const router = createBrowserRouter([
    {
        path: "/login",
        HydrateFallback: RouteLoading,
        lazy: lazyPage(() => import("@/pages/LoginPage"), "LoginPage"),
    },
    {
        element: <RequireAuth />,
        HydrateFallback: RouteLoading,
        children: [
            {
                path: "/",
                element: <AppLayout />,
                children: [
                    {
                        index: true,
                        lazy: lazyPage(
                            () => import("@/pages/DashboardPage"),
                            "DashboardPage"
                        ),
                    },
                    {
                        path: "users",
                        lazy: lazyPage(
                            () => import("@/pages/UsersPage"),
                            "UsersPage"
                        ),
                    },
                    {
                        path: "furry-image",
                        lazy: lazyPage(
                            () => import("@/pages/FurryImagePage"),
                            "FurryImagePage"
                        ),
                    },
                    {
                        path: "keyword-bomb",
                        lazy: lazyPage(
                            () => import("@/pages/KeywordBombPage"),
                            "KeywordBombPage"
                        ),
                    },
                    {
                        path: "join-approval",
                        lazy: lazyPage(
                            () => import("@/pages/JoinApprovalPage"),
                            "JoinApprovalPage"
                        ),
                    },
                    {
                        path: "forbidden",
                        lazy: lazyPage(
                            () => import("@/pages/ForbiddenPage"),
                            "ForbiddenPage"
                        ),
                    },
                    {
                        path: "*",
                        lazy: lazyPage(
                            () => import("@/pages/NotFoundPage"),
                            "NotFoundPage"
                        ),
                    },
                ],
            },
        ],
    },
]);
