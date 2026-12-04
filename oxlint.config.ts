import { defineConfig } from "oxlint";

/**
 * 严格模式：开启除 restriction / nursery 外的全部规则分类。
 *
 * - 所有违规均为 error，`pnpm lint` 会直接失败；
 * - 与代码格式化重叠或过度主观的风格规则在下方显式关闭；
 * - 真正的例外使用带理由的 `oxlint-disable-next-line`，不在这里放宽。
 */
export default defineConfig({
    plugins: [
        "eslint",
        "typescript",
        "unicorn",
        "oxc",
        "import",
        "promise",
        "node",
        "react",
        "react-perf",
        "jsx-a11y",
    ],
    categories: {
        correctness: "error",
        suspicious: "error",
        perf: "error",
        pedantic: "error",
        style: "error",
        restriction: "off",
        nursery: "off",
    },
    env: {
        builtin: true,
    },
    options: {
        // 禁止残留无效的禁用注释，避免例外清单逐渐失真。
        reportUnusedDisableDirectives: "error",
    },
    settings: {
        react: {
            version: "19.3.1",
        },
    },
    ignorePatterns: [
        "**/dist/**",
        "**/coverage/**",
        "**/.tmp/**",
        "**/*.min.*",
    ],
    overrides: [
        // Server 与配置文件运行在 Node 环境。
        {
            files: ["apps/server/**/*.{ts,mts,cts,js,mjs,cjs}"],
            env: { node: true, browser: false },
        },
        {
            files: [
                "**/*.config.{ts,mts,cts,js,mjs,cjs}",
                "apps/server/scripts/**/*.{js,mjs,cjs}",
            ],
            env: { node: true, browser: false },
        },
        // Dashboard 运行在浏览器环境。
        {
            files: ["apps/dashboard/src/**/*.{ts,tsx}"],
            env: { browser: true, node: false },
        },
        // 以下场景在获得 logger 之前就需要输出，保留 console 是刻意设计。
        {
            files: ["apps/server/src/libs/config.ts"],
            rules: { "eslint/no-console": "off" },
        },
        {
            files: ["apps/server/scripts/**/*.{js,mjs,cjs}"],
            rules: { "eslint/no-console": "off" },
        },
    ],
    rules: {
        // ---------------------------------------------------------------
        // 额外启用的 restriction 规则
        // （restriction 分类未整体开启，这里只挑对项目有明确价值的规则）
        // ---------------------------------------------------------------
        "eslint/no-console": "error",
        "eslint/no-param-reassign": "error",
        "eslint/no-var": "error",
        "typescript/no-explicit-any": "error",
        "typescript/no-require-imports": "error",
        "unicorn/no-abusive-eslint-disable": "error",
        "unicorn/prefer-node-protocol": "error",
        "unicorn/number-literal-case": "off",
        "eslint/no-restricted-imports": [
            "error",
            {
                patterns: [
                    {
                        group: ["@nokoribi/server", "@nokoribi/server/*"],
                        message: "Dashboard 不应依赖 Server 包。",
                    },
                    {
                        group: ["@nokoribi/dashboard", "@nokoribi/dashboard/*"],
                        message: "Server 不应依赖 Dashboard 包。",
                    },
                ],
            },
        ],

        // ---------------------------------------------------------------
        // 严格化的可选配置
        // ---------------------------------------------------------------
        // 项目统一使用函数声明；组件内部的箭头函数回调仍然允许。
        "eslint/func-style": [
            "error",
            "declaration",
            { allowArrowFunctions: true },
        ],
        // 与 verbatimModuleSyntax 配合：类型导入单独成句，允许与值导入并存。
        "eslint/no-duplicate-imports": [
            "error",
            { allowSeparateTypeImports: true },
        ],
        "typescript/consistent-type-definitions": ["error", "type"],
        // 副作用导入只允许样式与字体资源。
        "import/no-unassigned-import": [
            "error",
            { allow: ["**/*.css", "@fontsource-variable/**"] },
        ],
        "eslint/max-statements": ["error", 15],
        "eslint/max-lines-per-function": [
            "error",
            { max: 120, skipBlankLines: true, skipComments: true },
        ],
        "eslint/max-nested-callbacks": ["error", 4],
        // React 19 使用自动 JSX runtime，且页面深度以 8 层为界。
        "react/jsx-max-depth": ["error", { max: 8 }],

        // ---------------------------------------------------------------
        // 与 oxfmt 冲突或过度主观的规则（显式关闭，避免风格来回拉扯）
        // ---------------------------------------------------------------
        "eslint/capitalized-comments": "off",
        "eslint/id-length": "off",
        "eslint/init-declarations": "off",
        "eslint/no-continue": "off",
        "eslint/no-inline-comments": "off",
        "eslint/no-magic-numbers": "off",
        "eslint/no-ternary": "off",
        "eslint/no-warning-comments": "off",
        "eslint/one-var": "off",
        "eslint/prefer-named-capture-group": "off",
        "eslint/sort-imports": "off", // 由 oxfmt 的 sortImports 负责
        "eslint/sort-keys": "off",
        "eslint/sort-vars": "off",
        "eslint/vars-on-top": "off",
        "unicorn/filename-case": "off", // 组件 PascalCase、模块 camelCase
        "unicorn/max-nested-calls": "off",
        "unicorn/no-null": "off", // JSON / 第三方 API 合法使用 null
        "unicorn/numeric-separators-style": "off",
        "unicorn/prefer-query-selector": "off",
        "unicorn/relative-url-style": "off", // 与路径别名和 import.meta.url 冲突

        // import 插件的默认导出偏好不适合当前代码组织方式。
        "import/exports-last": "off",
        "import/group-exports": "off",
        "import/no-named-export": "off",
        "import/no-nodejs-modules": "off",
        "import/prefer-default-export": "off",

        // promise / node 插件中由接口或平台约定导致的误报。
        "node/callback-return": "off",
        "promise/avoid-new": "off",
        "promise/prefer-await-to-callbacks": "off",
        "promise/prefer-await-to-then": "off",

        // React 19 的自动 runtime 不再要求 React 在作用域内。
        "react/react-in-jsx-scope": "off",
    },
});
