import { useComputedColorScheme } from "@mantine/core";
import { useEffect } from "react";

/**
 * Keep the browser chrome color in sync with the resolved theme. Mantine
 * handles the document attribute and storage; this only updates the meta tag.
 */
export function ThemeColorSync() {
    const scheme = useComputedColorScheme("light");

    useEffect(() => {
        document.documentElement.style.colorScheme = scheme;
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta !== null) {
            meta.setAttribute(
                "content",
                scheme === "dark" ? "#050c15" : "#e8f2f9"
            );
        }
    }, [scheme]);

    return null;
}
