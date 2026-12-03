import { createBrowserRouter } from "react-router";

import { RequireAuth } from "@/components/RequireAuth";
import { AppLayout } from "@/layouts/AppLayout";
import { DashboardPage } from "@/pages/DashboardPage";
import { ForbiddenPage } from "@/pages/ForbiddenPage";
import { FurryImagePage } from "@/pages/FurryImagePage";
import { JoinApprovalPage } from "@/pages/JoinApprovalPage";
import { KeywordBombPage } from "@/pages/KeywordBombPage";
import { LoginPage } from "@/pages/LoginPage";
import { NotFoundPage } from "@/pages/NotFoundPage";

export const router = createBrowserRouter([
    {
        path: "/login",
        element: <LoginPage />,
    },
    {
        element: <RequireAuth />,
        children: [
            {
                path: "/",
                element: <AppLayout />,
                children: [
                    { index: true, element: <DashboardPage /> },
                    { path: "furry-image", element: <FurryImagePage /> },
                    { path: "keyword-bomb", element: <KeywordBombPage /> },
                    { path: "join-approval", element: <JoinApprovalPage /> },
                    { path: "forbidden", element: <ForbiddenPage /> },
                    { path: "*", element: <NotFoundPage /> },
                ],
            },
        ],
    },
]);
