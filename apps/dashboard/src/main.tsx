import "@fontsource-variable/fraunces";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router/dom";

import { AuthProvider } from "@/auth/AuthProvider";
import { router } from "@/router";

import "@/styles/global.css";

const container = document.getElementById("root");

if (container === null) {
    throw new Error("Missing #root container");
}

createRoot(container).render(
    <StrictMode>
        <AuthProvider>
            <RouterProvider router={router} />
        </AuthProvider>
    </StrictMode>
);
