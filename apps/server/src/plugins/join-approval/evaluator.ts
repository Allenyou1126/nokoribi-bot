import type { GroupJoinRequestNoticeEvent } from "qq-official-bot";

import type { JoinApprovalConfig } from "./types";

/** 判定只需要事件里的验证信息，便于 smoke 测试传入普通对象。 */
export type JoinApprovalRequest = Pick<
    GroupJoinRequestNoticeEvent,
    "verify_info"
>;

/**
 * 提取申请人填写的备注。
 *
 * 官方事件可能用 verify_message，也可能用 admin_review_qa 的问答答案；
 * 两者都是申请人填写的文本，统一送入关键词匹配。
 */
export function extractJoinRequestNote(
    request: JoinApprovalRequest
): string {
    const parts: string[] = [];
    const verify = request.verify_info;

    if (verify?.verify_message !== undefined) {
        const message = verify.verify_message.trim();
        if (message !== "") {
            parts.push(message);
        }
    }
    for (const qa of verify?.review_qa_list ?? []) {
        const answer = qa.answer.trim();
        if (answer !== "") {
            parts.push(answer);
        }
    }

    return parts.join("\n").trim();
}

/** 判定结果；approved 为 true 时带上命中的原始关键词。 */
export type JoinApprovalDecision =
    | { readonly approved: true; readonly matchedKeyword: string }
    | {
          readonly approved: false;
          readonly reason:
              | "disabled"
              | "no-active-condition"
              | "empty-note"
              | "keyword-miss";
      };

/**
 * 判断一条入群申请是否应该自动通过。
 *
 * 官方入群事件没有 QQ 等级，等级条件只存在于 UI 占位，
 * 因此这里只处理当前已启用的关键词条件。
 */
export function evaluateJoinRequest(
    config: JoinApprovalConfig,
    request: JoinApprovalRequest
): JoinApprovalDecision {
    if (!config.enabled) {
        return { approved: false, reason: "disabled" };
    }
    if (!config.keywordsEnabled || config.keywords.length === 0) {
        return { approved: false, reason: "no-active-condition" };
    }

    const note = extractJoinRequestNote(request);
    if (note === "") {
        return { approved: false, reason: "empty-note" };
    }

    const normalizedNote = note.toLowerCase();
    const matchedKeyword = config.keywords.find((keyword) =>
        normalizedNote.includes(keyword.toLowerCase())
    );
    if (matchedKeyword === undefined) {
        return { approved: false, reason: "keyword-miss" };
    }

    return { approved: true, matchedKeyword };
}
