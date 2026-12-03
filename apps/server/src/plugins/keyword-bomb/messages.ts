import { segment } from "qq-official-bot";
import type { ButtonElem } from "qq-official-bot";

import type { KeywordBombConfig } from "./types";

const ANSWER_COMMAND = "/keyword-bomb-answer";
const ANSWER_BUTTON_ID = "keyword-bomb-answer";

type RulesConfig = Pick<
    KeywordBombConfig,
    "delayMinSeconds" | "delayMaxSeconds" | "muteSeconds"
>;

function formatDuration(seconds: number): string {
    if (seconds >= 3600 && seconds % 3600 === 0) {
        return `${seconds} 秒（${seconds / 3600} 小时）`;
    }
    if (seconds >= 60 && seconds % 60 === 0) {
        return `${seconds} 秒（${seconds / 60} 分钟）`;
    }
    return `${seconds} 秒`;
}

function formatDelayRange(config: RulesConfig): string {
    return `${config.delayMinSeconds}–${config.delayMaxSeconds} 秒`;
}

/** 开局规则 Markdown；延迟与禁言时长来自当前群配置。 */
export function buildRulesMarkdown(config: RulesConfig): string {
    return [
        "## 💣 猜词炸弹已开启",
        "",
        "本群已经埋下炸弹词，猜中任意一个即可拆除。",
        "",
        "**直接触发**",
        `在群里直接触发炸弹词会触发延迟禁言：随机等待 ${formatDelayRange(config)}后，禁言 ${formatDuration(config.muteSeconds)}。`,
        "",
        "**提交猜测**",
        `点击下方「提交答案」按钮，或发送 \`${ANSWER_COMMAND} <你猜的词>\`。`,
        "",
        "- 猜错：禁言 1 分钟",
        "- 猜中：拆弹成功，本群猜词炸弹关闭",
        "",
        "群主/管理员不会被禁言；提交答案时只填写猜测的词。",
    ].join("\n");
}

/** Markdown 不可用时的纯文本兜底。 */
export function buildPlainRules(config: RulesConfig): string {
    return [
        "💣 猜词炸弹已开启",
        "",
        `本群已经埋下炸弹词，猜中任意一个即可拆除。在群里直接触发炸弹词会触发延迟禁言：随机等待 ${formatDelayRange(config)}后，禁言 ${formatDuration(config.muteSeconds)}。`,
        "",
        `提交猜测：发送 ${ANSWER_COMMAND} <你猜的词>。`,
        "",
        "猜错：禁言 1 分钟",
        "猜中：拆弹成功，本群猜词炸弹关闭",
        "",
        "群主/管理员不会被禁言；提交答案时只填写猜测的词。",
    ].join("\n");
}

/** 答对后的 Markdown 恭喜。 */
export function buildCorrectMarkdown(keyword: string): string {
    return [
        "## 🎉 拆弹成功",
        "",
        `恭喜！你猜中了炸弹词 **${keyword}**，本群猜词炸弹已关闭。`,
    ].join("\n");
}

/** Markdown 不可用时的纯文本恭喜。 */
export function buildPlainCorrect(keyword: string): string {
    return `🎉 恭喜！你猜中了炸弹词「${keyword}」，本群猜词炸弹已关闭。`;
}

/** 点击后自动填充 `/keyword-bomb-answer `，由用户补上猜测词。 */
export function buildSubmitAnswerButton(): ButtonElem {
    return segment.button({
        id: ANSWER_BUTTON_ID,
        render_data: {
            label: "提交答案",
            visited_label: "提交答案",
            style: 1,
        },
        action: {
            type: 2,
            permission: { type: 2 },
            data: `${ANSWER_COMMAND} `,
            unsupport_tips: "请升级 QQ 版本后重试",
            enter: false,
        },
    });
}
