/* oxlint-disable max-classes-per-file -- 领域错误集中定义，API/命令层统一映射 */

/** guess-word 的领域错误；API/命令层把它们映射成用户可见的提示。 */
export class GuessWordError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "GuessWordError";
    }
}

/** 输入不合法（空名称、词太长、名称重复等）。 */
export class GuessWordValidationError extends GuessWordError {
    constructor(message: string) {
        super(message);
        this.name = "GuessWordValidationError";
    }
}

/** 找不到词库/群/轮次等资源。 */
export class GuessWordNotFoundError extends GuessWordError {
    constructor(message: string) {
        super(message);
        this.name = "GuessWordNotFoundError";
    }
}

/** 词库仍被群加入，不能删除或清空。 */
export class GuessWordInUseError extends GuessWordError {
    constructor(message: string) {
        super(message);
        this.name = "GuessWordInUseError";
    }
}
