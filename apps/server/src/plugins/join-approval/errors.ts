/* oxlint-disable max-classes-per-file -- 两个 join-approval 配置错误类型集中在此 */

/** 配置值不合法时抛出，API 层据此返回 400。 */
export class JoinApprovalConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "JoinApprovalConfigError";
    }
}

/** 配置在读取后被其他请求修改时抛出，API 层据此返回 409。 */
export class JoinApprovalConflictError extends Error {
    constructor(
        message = "Join approval config was modified by another request."
    ) {
        super(message);
        this.name = "JoinApprovalConflictError";
    }
}
