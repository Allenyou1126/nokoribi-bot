/* oxlint-disable max-lines -- 毛毛、别名、图片分页与随机抽取共用同一套表查询 */
import { randomInt } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";

import type { Kysely } from "kysely";

import type { DatabaseSchema, SchemaRegistry } from "@/libs/database";

import type { Furry, FurryImage } from "./types";

const FURIMG_SCHEMA = "furimg";
const FURIMG_MIGRATION = "001_create_furimg_tables";
const IMAGE_DIRECTORY = "furimg";

/** 已确认存在且可读取的图片。 */
export type ResolvedImage = {
    readonly filePath: string;
    readonly fileSize: number;
};

/** 随机图片查询结果，调用方据此生成用户提示或发送消息。 */
export type RandomImageResult =
    | {
          readonly status: "ok";
          readonly furry: Furry;
          readonly image: ResolvedImage;
      }
    | {
          readonly status: "not-found";
          readonly name: string;
      }
    | {
          readonly status: "no-image";
          readonly furry: Furry;
      }
    | {
          readonly status: "empty";
      };

type ImageGroup = {
    readonly furry: Furry;
    readonly images: ResolvedImage[];
};

function pickRandom<T>(items: readonly T[]): T | undefined {
    if (items.length === 0) {
        return undefined;
    }
    return items[randomInt(items.length)];
}

/** 图片根目录固定在配置目录下的 `data/furimg`，与上游默认布局一致。 */
export function resolveImageRoot(configDir: string): string {
    return path.resolve(configDir, "data", IMAGE_DIRECTORY);
}

/**
 * 注册上游三张表。
 *
 * 旧库已经有这些表，但新框架的迁移记录表里没有对应条目；使用
 * `IF NOT EXISTS` 让首次启动直接复用旧数据，而不是因重复建表失败。
 */
export function registerFurryImageSchema(schemas: SchemaRegistry): void {
    schemas.register({
        name: FURIMG_SCHEMA,
        migrations: {
            [FURIMG_MIGRATION]: {
                async up(db) {
                    await db.schema
                        .createTable("furimg_furries")
                        .ifNotExists()
                        .addColumn("id", "integer", (column) =>
                            column.primaryKey().autoIncrement()
                        )
                        .addColumn("name", "text", (column) =>
                            column.notNull().unique()
                        )
                        .execute();
                    await db.schema
                        .createTable("furimg_aliases")
                        .ifNotExists()
                        .addColumn("alias", "text", (column) =>
                            column.primaryKey()
                        )
                        .addColumn("furry_id", "integer", (column) =>
                            column
                                .notNull()
                                .references("furimg_furries.id")
                                .onDelete("cascade")
                        )
                        .execute();
                    await db.schema
                        .createTable("furimg_images")
                        .ifNotExists()
                        .addColumn("id", "integer", (column) =>
                            column.primaryKey().autoIncrement()
                        )
                        .addColumn("furry_id", "integer", (column) =>
                            column
                                .notNull()
                                .references("furimg_furries.id")
                                .onDelete("cascade")
                        )
                        .addColumn("path", "text", (column) =>
                            column.notNull().unique()
                        )
                        .execute();
                },
            },
        },
    });
}

/** 毛毛与图片的只读查询。 */
export class FurryImageStore {
    readonly #db: Kysely<DatabaseSchema>;
    readonly #imageRoot: string;

    constructor(db: Kysely<DatabaseSchema>, imageRoot: string) {
        this.#db = db;
        this.#imageRoot = imageRoot;
    }

    getImageRoot(): string {
        return this.#imageRoot;
    }

    async ensureImageRoot(): Promise<void> {
        await mkdir(this.#imageRoot, { recursive: true });
    }

    findFurryByName(name: string): Promise<Furry | undefined> {
        return this.#db
            .selectFrom("furimg_furries")
            .select(["id", "name"])
            .where("name", "=", name)
            .executeTakeFirst();
    }

    findFurryByAlias(alias: string): Promise<Furry | undefined> {
        return this.#db
            .selectFrom("furimg_aliases")
            .innerJoin(
                "furimg_furries",
                "furimg_furries.id",
                "furimg_aliases.furry_id"
            )
            .select(["furimg_furries.id", "furimg_furries.name"])
            .where("furimg_aliases.alias", "=", alias)
            .executeTakeFirst();
    }

    /** 先按显示名称查找，再回退到别名。 */
    async resolveFurry(name: string): Promise<Furry | undefined> {
        const furry = await this.findFurryByName(name);
        if (furry !== undefined) {
            return furry;
        }
        return this.findFurryByAlias(name);
    }

    listImages(furryId: number): Promise<FurryImage[]> {
        return this.#db
            .selectFrom("furimg_images")
            .select(["id", "furry_id", "path"])
            .where("furry_id", "=", furryId)
            .orderBy("id")
            .execute();
    }

    /** 按页读取一只毛毛的图片；调用方负责计算 offset。 */
    listImagePage(
        furryId: number,
        limit: number,
        offset: number
    ): Promise<FurryImage[]> {
        return this.#db
            .selectFrom("furimg_images")
            .select(["id", "furry_id", "path"])
            .where("furry_id", "=", furryId)
            .orderBy("id")
            .limit(limit)
            .offset(offset)
            .execute();
    }

    /** 统计一只毛毛的图片总数。 */
    async countImages(furryId: number): Promise<number> {
        const row = await this.#db
            .selectFrom("furimg_images")
            .select((expression) => expression.fn.countAll().as("count"))
            .where("furry_id", "=", furryId)
            .executeTakeFirst();
        return row === undefined ? 0 : Number(row.count);
    }

    /** 查询一只指定毛毛或全部毛毛的随机可用图片。 */
    async findRandomImage(name?: string): Promise<RandomImageResult> {
        if (name === undefined || name === "") {
            const picked = await this.#pickRandomAvailableImage();
            return picked === undefined
                ? { status: "empty" }
                : { status: "ok", ...picked };
        }

        const furry = await this.resolveFurry(name);
        if (furry === undefined) {
            return { status: "not-found", name };
        }

        const image = pickRandom(await this.#pickAvailableImages(furry.id));
        return image === undefined
            ? { status: "no-image", furry }
            : { status: "ok", furry, image };
    }

    /** 把数据库里的相对路径解析为根目录内的真实文件。 */
    async resolveImageFile(
        relativePath: string
    ): Promise<ResolvedImage | undefined> {
        const root = path.resolve(this.#imageRoot);
        const filePath = path.resolve(root, relativePath);
        const relative = path.relative(root, filePath);

        if (
            relative === "" ||
            relative === ".." ||
            relative.startsWith(`..${path.sep}`) ||
            path.isAbsolute(relative)
        ) {
            return undefined;
        }

        try {
            const info = await stat(filePath);
            return info.isFile()
                ? { filePath, fileSize: info.size }
                : undefined;
        } catch {
            return undefined;
        }
    }

    async #pickAvailableImages(furryId: number): Promise<ResolvedImage[]> {
        const images = await this.listImages(furryId);
        const resolved = await Promise.all(
            images.map((image) => this.resolveImageFile(image.path))
        );
        return resolved.filter(
            (image): image is ResolvedImage => image !== undefined
        );
    }

    async #pickRandomAvailableImage(): Promise<
        { furry: Furry; image: ResolvedImage } | undefined
    > {
        const rows = await this.#db
            .selectFrom("furimg_images")
            .innerJoin(
                "furimg_furries",
                "furimg_furries.id",
                "furimg_images.furry_id"
            )
            .select([
                "furimg_furries.id as furry_id",
                "furimg_furries.name as furry_name",
                "furimg_images.path as image_path",
            ])
            .execute();

        const resolved = await Promise.all(
            rows.map(async (row) => {
                const image = await this.resolveImageFile(row.image_path);
                return image === undefined ? undefined : { row, image };
            })
        );

        const groups = new Map<number, ImageGroup>();
        for (const entry of resolved) {
            if (entry === undefined) {
                continue;
            }
            const group = groups.get(entry.row.furry_id) ?? {
                furry: {
                    id: entry.row.furry_id,
                    name: entry.row.furry_name,
                },
                images: [],
            };
            group.images.push(entry.image);
            groups.set(entry.row.furry_id, group);
        }

        const group = pickRandom([...groups.values()]);
        if (group === undefined) {
            return undefined;
        }
        const image = pickRandom(group.images);
        return image === undefined ? undefined : { furry: group.furry, image };
    }
}
