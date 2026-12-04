import type { GroupMessageEvent } from "qq-official-bot";

const MANAGER_ROLE_VALUES = new Set(["owner", "admin", "2", "4"]);

/** 群消息发送者是否为群主或管理员。 */
export function isGroupManager(event: GroupMessageEvent): boolean {
    return event.sender.permissions.some((role) =>
        MANAGER_ROLE_VALUES.has(String(role))
    );
}
