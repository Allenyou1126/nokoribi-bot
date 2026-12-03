import type { Logger } from "log4js";
import type { Bot, GroupJoinRequestNoticeEvent } from "qq-official-bot";

import { evaluateJoinRequest } from "./evaluator";
import type { JoinApprovalStore } from "./store";

/** 处理器只依赖入群申请事件中的这些字段，便于 smoke 测试构造。 */
export type JoinApprovalEvent = Pick<
    GroupJoinRequestNoticeEvent,
    "group_id" | "user_id" | "join_request_id" | "verify_info" | "auto_approved"
>;

export type JoinApprovalProcessorOptions = {
    readonly bot: Bot;
    readonly store: JoinApprovalStore;
    readonly logger: Logger;
};

function maskId(value: string): string {
    return value.length <= 12
        ? value
        : `${value.slice(0, 6)}…${value.slice(-4)}`;
}

/** 入群申请的自动通过判定与审批调用。 */
export class JoinApprovalProcessor {
    readonly #bot: Bot;
    readonly #store: JoinApprovalStore;
    readonly #logger: Logger;

    constructor(options: JoinApprovalProcessorOptions) {
        this.#bot = options.bot;
        this.#store = options.store;
        this.#logger = options.logger;
    }

    async handle(event: JoinApprovalEvent): Promise<void> {
        try {
            await this.#handle(event);
        } catch (error) {
            this.#logger.error(
                `Join approval handler failed for group ${maskId(event.group_id)}: ${
                    error instanceof Error ? error.message : String(error)
                }`
            );
        }
    }

    async #handle(event: JoinApprovalEvent): Promise<void> {
        if (event.auto_approved !== undefined) {
            this.#logger.debug(
                `Skip platform auto-approved join request for group ${maskId(event.group_id)}.`
            );
            return;
        }

        const config = await this.#store.get(event.group_id);
        if (config === undefined || !config.enabled) {
            this.#logger.debug(
                `Skip join request for group ${maskId(event.group_id)}: auto approval is not enabled.`
            );
            return;
        }

        const decision = evaluateJoinRequest(config, event);
        if (!decision.approved) {
            this.#logger.debug(
                `Skip join request for group ${maskId(event.group_id)}: ${decision.reason}.`
            );
            return;
        }

        await this.#approve(event, decision.matchedKeyword);
    }

    async #approve(
        event: JoinApprovalEvent,
        matchedKeyword: string
    ): Promise<void> {
        if (
            event.user_id.trim() === "" ||
            event.join_request_id.trim() === ""
        ) {
            this.#logger.warn(
                `Cannot auto-approve join request for group ${maskId(event.group_id)}: missing member or request id.`
            );
            return;
        }

        try {
            await this.#bot.approveGroupJoinRequest(
                event.group_id,
                event.user_id,
                {
                    op: "approve",
                    join_request_id: event.join_request_id,
                }
            );
        } catch (error) {
            this.#logger.warn(
                `Failed to auto-approve join request for group ${maskId(event.group_id)}: ${
                    error instanceof Error ? error.message : String(error)
                }`
            );
            return;
        }

        this.#logger.info(
            `Auto-approved join request for group ${maskId(event.group_id)} (matched keyword "${matchedKeyword}").`
        );
    }
}
