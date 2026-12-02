import { defineConfig } from "tsdown";

export default defineConfig({
    entry: ["src/main.ts", "src/plugins/*/index.ts"],
    unbundle: true,
    root: "src",
    minify: true,
    dts: false,
    exports: false,
    platform: "node",
    alias: {
        "@": "src",
    },
    outDir: "./dist",
    clean: true,
    sourcemap: true,
});
