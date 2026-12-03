import { segment } from "qq-official-bot";
import type { ButtonElem } from "qq-official-bot";

import type { Furry } from "./types";

const AGAIN_BUTTON_ID = "furimg-again";

/** 生成图片、毛毛信息与“再来一张”按钮共用的 Markdown 卡片。 */
export function buildFurryMarkdown(
    furry: Furry,
    imageMarkdown?: string
): string {
    const lines = ["## 🦊 来只毛", "", `**#${furry.id}「${furry.name}」**`, ""];
    if (imageMarkdown !== undefined) {
        lines.push(imageMarkdown, "");
    }
    lines.push("> 这是为你随机抽取的一张毛毛图片，点击下方按钮再来一张。");
    return lines.join("\n");
}

/** “再来一张”按钮：点击后直接发送同一只毛毛的 `/来只毛` 指令。 */
export function buildAgainButton(name: string): ButtonElem {
    return segment.button({
        id: AGAIN_BUTTON_ID,
        render_data: {
            label: "再来一张",
            visited_label: "再来一张",
            style: 1,
        },
        action: {
            type: 2,
            permission: { type: 2 },
            data: `/来只毛 ${name}`,
            unsupport_tips: "请升级 QQ 版本后重试",
            enter: true,
        },
    });
}
