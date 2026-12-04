/* oxlint-disable max-lines -- 毛毛、别名、图片分页与随机抽取共用同一套表查询 */
import type { Kysely } from "kysely";
import type { Logger } from "log4js";

import type { DatabaseSchema } from "@/libs/database";

import {
    groupAliases,
    isUniqueConstraintError,
    normalizeAlias,
    normalizeName,
} from "./admin-input";
import { FurryImageAdminError } from "./admin-types";
import type {
    FurryDetail,
    FurryImagePage,
    FurrySummary,
    ReadImageResult,
} from "./admin-types";
import { FurryImageFileStore } from "./file-store";
import type { FurryImageStore } from "./store";
import type { Furry, FurryImage } from "./types";

/** 管理 API 使用的毛毛、别名与图片写操作。 */
export class FurryImageAdminService {
    readonly #db: Kysely<DatabaseSchema>;
    readonly #store: FurryImageStore;
    readonly #files: FurryImageFileStore;

    constructor(
        db: Kysely<DatabaseSchema>,
        store: FurryImageStore,
        logger: Logger
    ) {
        this.#db = db;
        this.#store = store;
        this.#files = new FurryImageFileStore(store, logger);
    }

    async listFurries(): Promise<FurrySummary[]> {
        const [furries, aliases, counts] = await Promise.all([
            this.#db
                .selectFrom("furimg_furries")
                .select(["id", "name"])
                .orderBy("id")
                .execute(),
            this.#db
                .selectFrom("furimg_aliases")
                .select(["alias", "furry_id"])
                .orderBy("alias")
                .execute(),
            this.#db
                .selectFrom("furimg_images")
                .select("furry_id")
                .select((expression) => expression.fn.countAll().as("count"))
                .groupBy("furry_id")
                .execute(),
        ]);

        const aliasesByFurry = groupAliases(aliases);
        const countsByFurry = new Map<number, number>(
            counts.map((row): [number, number] => [
                row.furry_id,
                Number(row.count),
            ])
        );

        return furries.map((furry) => ({
            furry,
            aliases: aliasesByFurry.get(furry.id) ?? [],
            imageCount: countsByFurry.get(furry.id) ?? 0,
        }));
    }

    async getFurryDetail(id: number): Promise<FurryDetail | undefined> {
        const furry = await this.#getFurry(id);
        if (furry === undefined) {
            return undefined;
        }
        const [aliases, imageCount] = await Promise.all([
            this.#listAliases(id),
            this.#store.countImages(id),
        ]);
        return { furry, aliases, imageCount };
    }

    async listImagePage(
        furryId: number,
        page: number,
        pageSize: number
    ): Promise<FurryImagePage | undefined> {
        const furry = await this.#getFurry(furryId);
        if (furry === undefined) {
            return undefined;
        }
        const total = await this.#store.countImages(furryId);
        const totalPages = Math.ceil(total / pageSize);
        const actualPage =
            totalPages === 0 ? 1 : Math.min(Math.max(1, page), totalPages);
        const images =
            total === 0
                ? []
                : await this.#store.listImagePage(
                      furryId,
                      pageSize,
                      (actualPage - 1) * pageSize
                  );
        return {
            images,
            page: actualPage,
            pageSize,
            total,
            totalPages,
        };
    }

    async createFurry(value: string): Promise<Furry> {
        const name = normalizeName(value);
        const existing = await this.#db
            .selectFrom("furimg_furries")
            .select("id")
            .where("name", "=", name)
            .executeTakeFirst();
        if (existing !== undefined) {
            throw new FurryImageAdminError(
                "conflict",
                `Furry "${name}" already exists.`
            );
        }

        try {
            return await this.#db
                .insertInto("furimg_furries")
                .values({ name })
                .returning(["id", "name"])
                .executeTakeFirstOrThrow();
        } catch (error) {
            if (isUniqueConstraintError(error)) {
                throw new FurryImageAdminError(
                    "conflict",
                    `Furry "${name}" already exists.`
                );
            }
            throw error;
        }
    }

    async renameFurry(id: number, value: string): Promise<Furry | undefined> {
        const name = normalizeName(value);
        const furry = await this.#getFurry(id);
        if (furry === undefined) {
            return undefined;
        }
        if (furry.name === name) {
            return furry;
        }

        const existing = await this.#db
            .selectFrom("furimg_furries")
            .select("id")
            .where("name", "=", name)
            .where("id", "!=", id)
            .executeTakeFirst();
        if (existing !== undefined) {
            throw new FurryImageAdminError(
                "conflict",
                `Furry "${name}" already exists.`
            );
        }

        try {
            await this.#db
                .updateTable("furimg_furries")
                .set({ name })
                .where("id", "=", id)
                .execute();
            return { ...furry, name };
        } catch (error) {
            if (isUniqueConstraintError(error)) {
                throw new FurryImageAdminError(
                    "conflict",
                    `Furry "${name}" already exists.`
                );
            }
            throw error;
        }
    }

    async deleteFurry(id: number): Promise<Furry | undefined> {
        const furry = await this.#getFurry(id);
        if (furry === undefined) {
            return undefined;
        }
        const images = await this.#store.listImages(id);
        await this.#db
            .deleteFrom("furimg_furries")
            .where("id", "=", id)
            .execute();
        await this.#files.removeImages(images);
        return furry;
    }

    async setAlias(
        furryId: number,
        value: string
    ): Promise<{ alias: string; furryId: number } | undefined> {
        const alias = normalizeAlias(value);
        const furry = await this.#getFurry(furryId);
        if (furry === undefined) {
            return undefined;
        }

        await this.#db
            .insertInto("furimg_aliases")
            .values({ alias, furry_id: furryId })
            .onConflict((conflict) =>
                conflict.column("alias").doUpdateSet({ furry_id: furryId })
            )
            .execute();
        return { alias, furryId };
    }

    async deleteAlias(furryId: number, value: string): Promise<boolean> {
        const alias = normalizeAlias(value);
        const result = await this.#db
            .deleteFrom("furimg_aliases")
            .where("alias", "=", alias)
            .where("furry_id", "=", furryId)
            .executeTakeFirst();
        return result.numDeletedRows > 0n;
    }

    async addImage(
        furryId: number,
        data: Uint8Array,
        extension: string
    ): Promise<FurryImage | undefined> {
        const furry = await this.#getFurry(furryId);
        if (furry === undefined) {
            return undefined;
        }

        const saved = await this.#files.save(furryId, data, extension);
        try {
            return await this.#db
                .insertInto("furimg_images")
                .values({ furry_id: furryId, path: saved.relativePath })
                .returning(["id", "furry_id", "path"])
                .executeTakeFirstOrThrow();
        } catch (error) {
            await this.#files.removeFile(saved.filePath);
            throw error;
        }
    }

    async readImage(id: number): Promise<ReadImageResult | undefined> {
        const image = await this.#getImage(id);
        if (image === undefined) {
            return undefined;
        }
        const data = await this.#files.read(image);
        return data === undefined ? undefined : { image, data };
    }

    async deleteImage(id: number): Promise<FurryImage | undefined> {
        const image = await this.#getImage(id);
        if (image === undefined) {
            return undefined;
        }
        await this.#db
            .deleteFrom("furimg_images")
            .where("id", "=", id)
            .execute();
        await this.#files.removeImage(image);
        return image;
    }

    #getFurry(id: number): Promise<Furry | undefined> {
        return this.#db
            .selectFrom("furimg_furries")
            .select(["id", "name"])
            .where("id", "=", id)
            .executeTakeFirst();
    }

    #getImage(id: number): Promise<FurryImage | undefined> {
        return this.#db
            .selectFrom("furimg_images")
            .select(["id", "furry_id", "path"])
            .where("id", "=", id)
            .executeTakeFirst();
    }

    async #listAliases(furryId: number): Promise<string[]> {
        const rows = await this.#db
            .selectFrom("furimg_aliases")
            .select("alias")
            .where("furry_id", "=", furryId)
            .orderBy("alias")
            .execute();
        return rows.map((row) => row.alias);
    }
}
