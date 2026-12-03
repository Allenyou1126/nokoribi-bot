/** 配置值不合法时抛出，API 层据此返回 400。 */
export class JoinApprovalConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "JoinApprovalConfigError";
    }
}
