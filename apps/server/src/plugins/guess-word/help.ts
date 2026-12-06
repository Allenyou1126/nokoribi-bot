const HELP_TITLE = "猜词玩法帮助";
const HELP_INTRO = "正常聊天会给相似度提示；猜中 +1 分，立即换下一轮。";
const HELP_FOOTER =
    "`/猜词` 系列需在群内以 `/猜词` 开头；`提交猜词` 支持 `/提交猜词` 与 @ 形式。";
const HELP_FOOTER_PLAIN =
    "/猜词 系列需在群内以 /猜词 开头；提交猜词 支持 /提交猜词 与 @ 形式。";

type HelpEntry = {
    readonly command: string;
    readonly description: string;
};

type HelpGroup = {
    readonly title: string;
    readonly entries: readonly HelpEntry[];
};

const HELP_GROUPS: readonly HelpGroup[] = [
    {
        title: "群主/管理员",
        entries: [
            {
                command: "/猜词 开启 [词库名]",
                description: "加入词库并开始；不带库名时用已加入的词库重开。",
            },
            {
                command: "/猜词 关闭 [词库名]",
                description: "移出词库；不带库名时关闭游戏并保留词库。",
            },
            {
                command: "/猜词 跳过",
                description: "跳过本轮、公布答案、不积分。",
            },
            {
                command: "/猜词 提示",
                description:
                    "开关 TopK 满后的定时提示，间隔由插件配置决定。",
            },
        ],
    },
    {
        title: "所有群友",
        entries: [
            {
                command: "/猜词 词库",
                description: "查看可用词库。",
            },
            {
                command: "/猜词 分数",
                description: "查看自己的今日/累计分。",
            },
            {
                command: "/猜词 字数",
                description: "查看本轮答案字数。",
            },
            {
                command: "/猜词 topk",
                description: "查看本轮相近词 TopK。",
            },
            {
                command: "/猜词 日榜",
                description: "查看今日榜（北京时间）。",
            },
            {
                command: "/猜词 总榜",
                description: "查看累计榜。",
            },
        ],
    },
    {
        title: "提交猜词（单独命令）",
        entries: [
            {
                command: "/提交猜词 <答案>",
                description:
                    "显式提交猜词；也可以直接发词，或 @机器人 /提交猜词 <答案>。",
            },
        ],
    },
];

export function helpMarkdown(): string {
    const lines = [
        `## ${HELP_TITLE}`,
        "",
        `**怎么玩**：${HELP_INTRO}`,
    ];
    for (const group of HELP_GROUPS) {
        lines.push("", `### ${group.title}`);
        for (const entry of group.entries) {
            lines.push(`- \`${entry.command}\`：${entry.description}`);
        }
    }
    lines.push("", `> ${HELP_FOOTER}`);
    return lines.join("\n");
}

export function helpPlain(): string {
    const lines = [`【${HELP_TITLE}】`, `怎么玩：${HELP_INTRO}`];
    for (const group of HELP_GROUPS) {
        lines.push("", `【${group.title}】`);
        for (const entry of group.entries) {
            lines.push(`- ${entry.command}：${entry.description}`);
        }
    }
    lines.push("", HELP_FOOTER_PLAIN);
    return lines.join("\n");
}
