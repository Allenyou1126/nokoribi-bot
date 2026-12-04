import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Logger } from "log4js";

import { requireRole, tokenAuth } from "@/libs/auth";
import { notFound } from "@/libs/auth/responses";

import {
    adminError,
    aliasValidator,
    FURRY_IMAGE_BASE_PATH,
    FURRY_IMAGE_ROLE,
    MAX_UPLOAD_BODY_BYTES,
    nameValidator,
    parseId,
    readImagePageQuery,
    readUpload,
    sendImageFile,
    serializeDetail,
    serializeImage,
    serializeImagePage,
    serializeSummary,
} from "./api-helpers";
import type { FurryImageAdminService } from "./management";

function registerFurryRoutes(
    router: Hono,
    service: FurryImageAdminService
): void {
    router.get("/furries", async (c) => {
        const furries = await service.listFurries();
        return c.json(furries.map((summary) => serializeSummary(summary)));
    });

    router.post("/furries", nameValidator, async (c) => {
        const { name } = c.req.valid("json");
        const furry = await service.createFurry(name);
        return c.json({ id: furry.id, name: furry.name }, 201);
    });

    router.get("/furries/:id", async (c) => {
        const id = parseId(c, "id");
        if (id instanceof Response) {
            return id;
        }
        const detail = await service.getFurryDetail(id);
        if (detail === undefined) {
            return notFound(c, "Furry not found.");
        }
        return c.json(serializeDetail(detail));
    });

    router.patch("/furries/:id", nameValidator, async (c) => {
        const id = parseId(c, "id");
        if (id instanceof Response) {
            return id;
        }
        const { name } = c.req.valid("json");
        const furry = await service.renameFurry(id, name);
        if (furry === undefined) {
            return notFound(c, "Furry not found.");
        }
        const detail = await service.getFurryDetail(id);
        if (detail === undefined) {
            return notFound(c, "Furry not found.");
        }
        return c.json(serializeDetail(detail));
    });

    router.delete("/furries/:id", async (c) => {
        const id = parseId(c, "id");
        if (id instanceof Response) {
            return id;
        }
        const furry = await service.deleteFurry(id);
        if (furry === undefined) {
            return notFound(c, "Furry not found.");
        }
        return c.body(null, 204);
    });
}

function registerAliasRoutes(
    router: Hono,
    service: FurryImageAdminService
): void {
    router.put("/furries/:id/aliases", aliasValidator, async (c) => {
        const id = parseId(c, "id");
        if (id instanceof Response) {
            return id;
        }
        const { alias } = c.req.valid("json");
        const result = await service.setAlias(id, alias);
        if (result === undefined) {
            return notFound(c, "Furry not found.");
        }
        return c.json(result);
    });

    router.delete("/furries/:id/aliases", aliasValidator, async (c) => {
        const id = parseId(c, "id");
        if (id instanceof Response) {
            return id;
        }
        const { alias } = c.req.valid("json");
        const removed = await service.deleteAlias(id, alias);
        if (!removed) {
            return notFound(c, "Alias not found for this furry.");
        }
        return c.body(null, 204);
    });
}

function registerImageRoutes(
    router: Hono,
    service: FurryImageAdminService
): void {
    const imageBodyLimit = bodyLimit({
        maxSize: MAX_UPLOAD_BODY_BYTES,
        onError: (c) => c.json({ error: "Image upload is too large." }, 413),
    });

    router.post("/furries/:id/images", imageBodyLimit, async (c) => {
        const id = parseId(c, "id");
        if (id instanceof Response) {
            return id;
        }
        const upload = await readUpload(c);
        if (upload instanceof Response) {
            return upload;
        }
        const image = await service.addImage(id, upload.data, upload.extension);
        if (image === undefined) {
            return notFound(c, "Furry not found.");
        }
        return c.json(serializeImage(image), 201);
    });

    router.get("/furries/:id/images", async (c) => {
        const id = parseId(c, "id");
        if (id instanceof Response) {
            return id;
        }
        const query = readImagePageQuery(c);
        if (query instanceof Response) {
            return query;
        }
        const page = await service.listImagePage(
            id,
            query.page,
            query.pageSize
        );
        if (page === undefined) {
            return notFound(c, "Furry not found.");
        }
        return c.json(serializeImagePage(page));
    });

    router.get("/images/:id/file", (c) => sendImageFile(c, service));

    router.delete("/images/:id", async (c) => {
        const id = parseId(c, "id");
        if (id instanceof Response) {
            return id;
        }
        const image = await service.deleteImage(id);
        if (image === undefined) {
            return notFound(c, "Image not found.");
        }
        return c.body(null, 204);
    });
}

export type FurryImageApiDependencies = {
    readonly service: FurryImageAdminService;
    readonly logger: Logger;
};

/** 注册 `/api/furry-image/*` 管理 API。 */
export function registerFurryImageRoutes(
    api: Hono,
    dependencies: FurryImageApiDependencies
): void {
    const router = new Hono();
    router.use("*", tokenAuth(), requireRole(FURRY_IMAGE_ROLE));
    router.onError((error, c) => adminError(c, error));

    registerFurryRoutes(router, dependencies.service);
    registerAliasRoutes(router, dependencies.service);
    registerImageRoutes(router, dependencies.service);

    api.route(FURRY_IMAGE_BASE_PATH, router);
    dependencies.logger.info(
        `Furry image API registered at /api${FURRY_IMAGE_BASE_PATH}.`
    );
}
