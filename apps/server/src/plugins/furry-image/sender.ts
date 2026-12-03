import path from "node:path";

import type { Logger } from "log4js";
import { segment } from "qq-official-bot";
import type { Bot, MaterialImageUploadResult } from "qq-official-bot";

import type { CommandSession } from "@/libs/command";

import { buildAgainButton, buildFurryMarkdown } from "./messages";
import type { ResolvedImage } from "./store";
import type { Furry } from "./types";

const MATERIAL_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const MATERIAL_MAX_BYTES = 10 * 1024 * 1024;

function isMaterialCompatible(image: ResolvedImage): boolean {
    return (
        image.fileSize > 0 &&
        image.fileSize <= MATERIAL_MAX_BYTES &&
        MATERIAL_EXTENSIONS.has(path.extname(image.filePath).toLowerCase())
    );
}

async function sendFallback(
    session: CommandSession,
    furry: Furry,
    image: ResolvedImage
): Promise<void> {
    await session.reply(segment.image(image.filePath));
    await session.reply([
        buildFurryMarkdown(furry),
        buildAgainButton(furry.name),
    ]);
}

/**
 * 发送一张随机毛毛图片。
 *
 * 优先上传为 Markdown 素材，把图片嵌进带按钮的同一条消息；素材格式、
 * 大小或上传接口不可用时降级为普通图片加无图 Markdown 卡片。
 */
export class FurryImageSender {
    readonly #bot: Bot;
    readonly #logger: Logger;

    constructor(bot: Bot, logger: Logger) {
        this.#bot = bot;
        this.#logger = logger;
    }

    async send(
        session: CommandSession,
        furry: Furry,
        image: ResolvedImage
    ): Promise<void> {
        if (!isMaterialCompatible(image)) {
            await sendFallback(session, furry, image);
            return;
        }

        const material = await this.#upload(image.filePath);
        if (material === undefined) {
            await sendFallback(session, furry, image);
            return;
        }

        try {
            await this.#sendMarkdown(session, furry, material);
        } finally {
            await this.#delete(material.image_id);
        }
    }

    async #upload(
        filePath: string
    ): Promise<MaterialImageUploadResult | undefined> {
        try {
            return await this.#bot.uploadMaterialImage(filePath);
        } catch (error) {
            this.#logger.debug(
                `Failed to upload furry image material "${filePath}".`,
                error instanceof Error ? error.message : String(error)
            );
            return undefined;
        }
    }

    async #delete(imageId: string): Promise<void> {
        try {
            await this.#bot.deleteMaterialImage(imageId);
        } catch (error) {
            this.#logger.warn(
                `Failed to delete furry image material "${imageId}".`,
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    async #sendMarkdown(
        session: CommandSession,
        furry: Furry,
        material: MaterialImageUploadResult
    ): Promise<void> {
        const imageMarkdown = this.#bot.materialService.imageMarkdown(
            material.url,
            "毛毛图片"
        );
        await session.reply([
            segment.markdown(buildFurryMarkdown(furry, imageMarkdown), {
                force_verify_image_resource: true,
            }),
            buildAgainButton(furry.name),
        ]);
    }
}
