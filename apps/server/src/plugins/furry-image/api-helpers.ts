import path from "node:path";

import type { Context } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";

import { badRequest, conflict, notFound } from "@/libs/auth/responses";

import { FurryImageAdminError } from "./admin-types";
import type { FurryDetail, FurryImagePage, FurrySummary } from "./admin-types";
import type { FurryImageAdminService } from "./management";
import type { FurryImage } from "./types";

export const FURRY_IMAGE_ROLE = "furry-image";
export const FURRY_IMAGE_BASE_PATH = "/furry-image";
export const DEFAULT_IMAGE_PAGE_SIZE = 24;
export const MAX_IMAGE_PAGE_SIZE = 100;

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_UPLOAD_BODY_BYTES = MAX_IMAGE_BYTES + 1024 * 1024;
const MAX_NAME_LENGTH = 100;
const MAX_ALIAS_LENGTH = 100;

const UPLOAD_EXTENSIONS: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/bmp": "bmp",
};

const IMAGE_CONTENT_TYPES: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
};

const NameBodySchema = z.object({
    name: z.string().min(1).max(MAX_NAME_LENGTH),
});

const AliasBodySchema = z.object({
    alias: z.string().min(1).max(MAX_ALIAS_LENGTH),
});

const IdSchema = z.coerce.number().int().positive();

const ImagePageQuerySchema = z.object({
    page: z.coerce.number().int().min(1),
    pageSize: z.coerce.number().int().min(1).max(MAX_IMAGE_PAGE_SIZE),
});

export const nameValidator = validator("json", (value, c) => {
    const result = NameBodySchema.safeParse(value);
    if (!result.success) {
        return c.json(
            {
                error: "Invalid furry.",
                details: z.prettifyError(result.error),
            },
            400
        );
    }
    return result.data;
});

export const aliasValidator = validator("json", (value, c) => {
    const result = AliasBodySchema.safeParse(value);
    if (!result.success) {
        return c.json(
            {
                error: "Invalid alias.",
                details: z.prettifyError(result.error),
            },
            400
        );
    }
    return result.data;
});

type UploadPayload = {
    readonly data: Uint8Array;
    readonly extension: string;
};

export function parseId(c: Context, parameter: string): number | Response {
    const result = IdSchema.safeParse(c.req.param(parameter));
    return result.success
        ? result.data
        : badRequest(c, `Invalid ${parameter}.`);
}

type ImagePageQuery = {
    readonly page: number;
    readonly pageSize: number;
};

/** 解析图片分页参数；缺省为第 1 页、每页 24 张。 */
export function readImagePageQuery(c: Context): ImagePageQuery | Response {
    const result = ImagePageQuerySchema.safeParse({
        page: c.req.query("page") ?? 1,
        pageSize: c.req.query("pageSize") ?? DEFAULT_IMAGE_PAGE_SIZE,
    });
    return result.success ? result.data : badRequest(c, "Invalid pagination.");
}

function validateUploadSize(c: Context, file: File): Response | undefined {
    if (file.size === 0) {
        return badRequest(c, "Image file is empty.");
    }
    if (file.size > MAX_IMAGE_BYTES) {
        return c.json(
            { error: `Image must not exceed ${MAX_IMAGE_BYTES} bytes.` },
            413
        );
    }
    return undefined;
}

function extensionForFile(file: File): string | undefined {
    const contentType = file.type.split(";")[0]?.trim().toLowerCase() ?? "";
    return UPLOAD_EXTENSIONS[contentType];
}

async function readUploadFile(c: Context): Promise<File | Response> {
    let raw: unknown;
    try {
        const body = await c.req.parseBody();
        raw = body.file;
    } catch {
        return badRequest(c, "Invalid multipart body.");
    }

    return raw instanceof File
        ? raw
        : badRequest(c, 'Expected a multipart field named "file".');
}

export async function readUpload(
    c: Context
): Promise<UploadPayload | Response> {
    const file = await readUploadFile(c);
    if (file instanceof Response) {
        return file;
    }

    const sizeError = validateUploadSize(c, file);
    if (sizeError !== undefined) {
        return sizeError;
    }

    const extension = extensionForFile(file);
    if (extension === undefined) {
        return badRequest(
            c,
            "Unsupported image type. Use png, jpeg, gif, webp or bmp."
        );
    }

    try {
        return { data: new Uint8Array(await file.arrayBuffer()), extension };
    } catch {
        return badRequest(c, "Failed to read uploaded image.");
    }
}

function imageUrl(id: number): string {
    return `/api${FURRY_IMAGE_BASE_PATH}/images/${id}/file`;
}

export function serializeImage(image: FurryImage): Record<string, unknown> {
    return {
        id: image.id,
        furryId: image.furry_id,
        path: image.path,
        url: imageUrl(image.id),
    };
}

export function serializeSummary(
    summary: FurrySummary
): Record<string, unknown> {
    return {
        id: summary.furry.id,
        name: summary.furry.name,
        aliases: summary.aliases,
        imageCount: summary.imageCount,
    };
}

export function serializeDetail(detail: FurryDetail): Record<string, unknown> {
    return {
        id: detail.furry.id,
        name: detail.furry.name,
        aliases: detail.aliases,
        imageCount: detail.imageCount,
    };
}

export function serializeImagePage(
    page: FurryImagePage
): Record<string, unknown> {
    return {
        images: page.images.map((image) => serializeImage(image)),
        page: page.page,
        pageSize: page.pageSize,
        total: page.total,
        totalPages: page.totalPages,
    };
}

function contentTypeForPath(filePath: string): string {
    return (
        IMAGE_CONTENT_TYPES[path.extname(filePath).toLowerCase()] ??
        "application/octet-stream"
    );
}

export function adminError(c: Context, error: unknown): Response {
    if (error instanceof FurryImageAdminError) {
        return error.code === "conflict"
            ? conflict(c, error.message)
            : badRequest(c, error.message);
    }
    throw error;
}

export async function sendImageFile(
    c: Context,
    service: FurryImageAdminService
): Promise<Response> {
    const id = parseId(c, "id");
    if (id instanceof Response) {
        return id;
    }
    const result = await service.readImage(id);
    if (result === undefined) {
        return notFound(c, "Image file not found.");
    }
    return c.body(new Uint8Array(result.data), 200, {
        "Content-Type": contentTypeForPath(result.image.path),
        "Cache-Control": "private, max-age=31536000, immutable",
    });
}
