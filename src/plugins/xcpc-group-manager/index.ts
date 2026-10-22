import { definePlugin } from "@fraqjs/fraq";

import config from "@/config";

const XCPCGroupManagerPlugin = definePlugin({
    name: "XCPCGroupManager",
    apply: (ctx) => {
        const { groupIds, qqLevelThreshold, answerKeywords } =
            config.xcpcGroupManager;
        const monitoredGroupIds = new Set(groupIds);
        const keywords = answerKeywords
            .map((keyword) => keyword.trim().toLowerCase())
            .filter((keyword) => keyword.length > 0);

        if (monitoredGroupIds.size === 0) {
            ctx.logger.warn(
                "未配置要监听的群号（xcpcGroupManager.groupIds），插件不会生效"
            );
            return;
        }
        if (keywords.length === 0) {
            ctx.logger.warn(
                "未配置加群问题答案关键字（xcpcGroupManager.answerKeywords），插件不会自动通过任何申请"
            );
            return;
        }

        ctx.on("group_join_request", async ({ data }) => {
            const {
                group_id,
                notification_seq,
                is_filtered,
                initiator_id,
                comment,
            } = data;
            if (!monitoredGroupIds.has(group_id)) {
                return;
            }

            const answer = comment.toLowerCase();
            const matchedKeyword = keywords.find((keyword) =>
                answer.includes(keyword)
            );
            if (!matchedKeyword) {
                ctx.logger.debug(
                    `用户 ${initiator_id} 的加群问题答案未匹配任何关键字，跳过自动通过（群 ${group_id}）`
                );
                return;
            }

            let qqLevel: number;
            try {
                const profile = await ctx.client.get_user_profile({
                    user_id: initiator_id,
                });
                qqLevel = profile.level;
            } catch (error) {
                ctx.logger.warn(
                    `获取用户 ${initiator_id} 的 QQ 等级失败，跳过自动通过（群 ${group_id}）`,
                    error
                );
                return;
            }
            if (qqLevel <= qqLevelThreshold) {
                ctx.logger.debug(
                    `用户 ${initiator_id} 的 QQ 等级 ${qqLevel} 不高于阈值 ${qqLevelThreshold}，跳过自动通过（群 ${group_id}）`
                );
                return;
            }

            try {
                await ctx.client.accept_group_request({
                    notification_seq,
                    notification_type: "join_request",
                    group_id,
                    is_filtered,
                });
            } catch (error) {
                ctx.logger.error(
                    `自动通过用户 ${initiator_id} 加入群 ${group_id} 的申请失败`,
                    error
                );
                return;
            }
            ctx.logger.info(
                `已自动通过用户 ${initiator_id} 加入群 ${group_id} 的申请（QQ 等级 ${qqLevel}，匹配关键字「${matchedKeyword}」）`
            );
        });
    },
});

export { XCPCGroupManagerPlugin, XCPCGroupManagerPlugin as default };
