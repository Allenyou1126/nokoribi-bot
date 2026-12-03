import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Logger } from "log4js";

import { FurryImageAdminError } from "./admin-types";
import type { FurryImageStore } from "./store";
import type { FurryImage } from "./types";

const ALLOWED_EXTENSIONS = new Set([
    "png",
    "jpg",
    "jpeg",
    "gif",
    "webp",
    "bmp",
]);

/** 已写入磁盘、尚未写入数据库的图片文件。 */
export type SavedImageFile = {
    readonly relativePath: string;
    readonly filePath: string;
};

/** 毛毛图片的磁盘读写与清理。 */
export class FurryImageFileStore {
    readonly #store: FurryImageStore;
    readonly #logger: Logger;

    constructor(store: FurryImageStore, logger: Logger) {
        this.#store = store;
        this.#logger = logger;
    }

    async save(
        furryId: number,
        data: Uint8Array,
        extension: string
    ): Promise<SavedImageFile> {
        if (!ALLOWED_EXTENSIONS.has(extension)) {
            throw new FurryImageAdminError(
                "invalid",
                "Unsupported image extension."
            );
        }

        const relativePath = `${furryId}/${randomUUID()}.${extension}`;
        const filePath = path.join(this.#store.getImageRoot(), relativePath);
        await mkdir(path.dirname(filePath), { recursive: true });
        await writeFile(filePath, data);
        return { relativePath, filePath };
    }

    async read(image: FurryImage): Promise<Buffer | undefined> {
        const resolved = await this.#store.resolveImageFile(image.path);
        return resolved === undefined ? undefined : readFile(resolved.filePath);
    }

    async removeImages(images: readonly FurryImage[]): Promise<void> {
        await Promise.all(images.map((image) => this.removeImage(image)));
    }

    async removeImage(image: FurryImage): Promise<void> {
        const resolved = await this.#store.resolveImageFile(image.path);
        if (resolved !== undefined) {
            await this.removeFile(resolved.filePath);
        }
    }

    async removeFile(filePath: string): Promise<void> {
        try {
            await rm(filePath, { force: true });
        } catch (error) {
            this.#logger.warn(
                `Failed to remove furry image file "${filePath}".`,
                error instanceof Error ? error.message : String(error)
            );
        }
    }
}
