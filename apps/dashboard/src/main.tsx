import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/space-grotesk";
import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import { localStorageColorSchemeManager, MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router/dom";

import { AuthProvider } from "@/auth/AuthProvider";
import { router } from "@/router";
import { cssVariablesResolver, theme } from "@/theme/theme";
import { ThemeColorSync } from "@/theme/ThemeColorSync";

import "@/styles/tokens.css";
import "@/styles/shell.css";
import "@/styles/keyword-bomb.css";
import "@/styles/furry-image.css";
import "@/styles/join-approval.css";
import "@/styles/users.css";

const colorSchemeManager = localStorageColorSchemeManager({
    key: "nokoribi.color-scheme.v1",
});

const container = document.getElementById("root");

if (container === null) {
    throw new Error("Missing #root container");
}

createRoot(container).render(
    <StrictMode>
        <MantineProvider
            defaultColorScheme="auto"
            colorSchemeManager={colorSchemeManager}
            theme={theme}
            cssVariablesResolver={cssVariablesResolver}
        >
            <ThemeColorSync />
            <Notifications position="bottom-right" />
            <AuthProvider>
                <RouterProvider router={router} />
            </AuthProvider>
        </MantineProvider>
    </StrictMode>
);
