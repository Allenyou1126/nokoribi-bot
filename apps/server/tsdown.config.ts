import { defineConfig } from "tsdown";

export default defineConfig({
    entry: [
        "src/main.ts",
        "src/plugins/*/index.ts",
        "src/plugins/guess-word/scorer-worker.ts",
    ],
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
