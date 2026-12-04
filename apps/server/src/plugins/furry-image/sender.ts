import { readFile } from "node:fs/promises";
import path from "node:path";

import type { Logger } from "log4js";
import { segment } from "qq-official-bot";
import type { Bot, MaterialImageUploadResult } from "qq-official-bot";

import type { CommandSession } from "@/libs/command";

import { readImageSize } from "./image-size";
import { buildAgainButton, buildFurryMarkdown } from "./messages";
import type { ResolvedImage } from "./store";
import type { Furry } from "./types";

const MATERIAL_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const MATERIAL_MAX_BYTES = 10 * 1024 * 1024;

type MarkdownImagePayload = {
    readonly material: MaterialImageUploadResult;
    readonly width: number;
    readonly height: number;
};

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

        const payload = await this.#prepare(image);
        if (payload === undefined) {
            await sendFallback(session, furry, image);
            return;
        }

        try {
            await this.#sendMarkdown(session, furry, payload);
        } finally {
            await this.#delete(payload.material.image_id);
        }
    }

    async #prepare(
        image: ResolvedImage
    ): Promise<MarkdownImagePayload | undefined> {
        let buffer: Buffer;
        try {
            buffer = await readFile(image.filePath);
        } catch (error) {
            this.#logger.debug(
                `Failed to read furry image "${image.filePath}".`,
                error instanceof Error ? error.message : String(error)
            );
            return undefined;
        }

        const size = readImageSize(buffer);
        if (size === undefined) {
            this.#logger.debug(
                `Failed to read furry image size "${image.filePath}".`
            );
            return undefined;
        }

        const material = await this.#upload(
            buffer,
            path.basename(image.filePath)
        );
        if (material === undefined) {
            return undefined;
        }
        return {
            material,
            width: size.width,
            height: size.height,
        };
    }

    async #upload(
        data: Buffer,
        fileName: string
    ): Promise<MaterialImageUploadResult | undefined> {
        try {
            return await this.#bot.uploadMaterialImage(data, { fileName });
        } catch (error) {
            this.#logger.debug(
                `Failed to upload furry image material "${fileName}".`,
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
        payload: MarkdownImagePayload
    ): Promise<void> {
        // 手机 QQ 对缺少宽高的 Markdown 图片更严格，显式尺寸可避免只显示占位符。
        const imageMarkdown = this.#bot.materialService.imageMarkdown(
            payload.material.url,
            "毛毛图片",
            payload.width,
            payload.height
        );
        await session.reply([
            segment.markdown(buildFurryMarkdown(furry, imageMarkdown), {
                force_verify_image_resource: true,
            }),
            buildAgainButton(furry.name),
        ]);
    }
}
