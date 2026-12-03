import type { Furry, FurryImage } from "./types";

/** 毛毛列表项：基础信息、别名与图片数量。 */
export type FurrySummary = {
    readonly furry: Furry;
    readonly aliases: readonly string[];
    readonly imageCount: number;
};

/** 毛毛详情：基础信息、别名与图片元数据。 */
export type FurryDetail = {
    readonly furry: Furry;
    readonly aliases: readonly string[];
    readonly images: readonly FurryImage[];
};

/** 读取图片文件的结果。 */
export type ReadImageResult = {
    readonly image: FurryImage;
    readonly data: Buffer;
};

export type FurryImageAdminErrorCode = "conflict" | "invalid";

/** 管理操作中可预期的业务错误。 */
export class FurryImageAdminError extends Error {
    readonly code: FurryImageAdminErrorCode;

    constructor(code: FurryImageAdminErrorCode, message: string) {
        super(message);
        this.name = "FurryImageAdminError";
        this.code = code;
    }
}
