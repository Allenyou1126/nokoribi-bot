import { createTheme } from "@mantine/core";
import type { CSSVariablesResolver } from "@mantine/core";

const ice = [
    "#eaf9ff",
    "#d5f2fe",
    "#aee8fc",
    "#7dd9f8",
    "#5fc8f2",
    "#4ab9e4",
    "#2e9fd8",
    "#0b6e99",
    "#095a7e",
    "#064763",
] as const;

export const theme = createTheme({
    primaryColor: "ice",
    primaryShade: { light: 4, dark: 4 },
    colors: { ice },
    defaultRadius: "md",
    fontFamily:
        '"Instrument Sans Variable", "Noto Sans SC", "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", system-ui, sans-serif',
    headings: {
        fontFamily:
            '"Space Grotesk Variable", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
        fontWeight: "600",
    },
    fontFamilyMonospace:
        '"JetBrains Mono Variable", "Noto Sans SC", ui-monospace, "SFMono-Regular", monospace',
});

export const cssVariablesResolver: CSSVariablesResolver = () => ({
    variables: {
        "--mantine-color-body": "var(--color-surface)",
        "--mantine-color-text": "var(--color-text)",
        "--mantine-color-dimmed": "var(--color-text-muted)",
        "--mantine-color-default": "var(--color-surface)",
        "--mantine-color-default-hover": "var(--color-surface-raised)",
        "--mantine-color-default-border": "var(--color-border-strong)",
        "--mantine-color-anchor": "var(--color-primary-strong)",
        "--mantine-radius-md": "10px",
        "--mantine-radius-lg": "18px",
        "--mantine-radius-xl": "24px",
        "--mantine-font-family": "var(--font-sans)",
        "--mantine-font-family-headings": "var(--font-display)",
        "--mantine-font-family-monospace": "var(--font-mono)",
    },
    light: {},
    dark: {},
});
