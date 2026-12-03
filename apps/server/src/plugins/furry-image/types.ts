import type { Generated, Selectable } from "kysely";

export type FurryTable = {
    id: Generated<number>;
    name: string;
};

export type AliasTable = {
    alias: string;
    furry_id: number;
};

export type ImageTable = {
    id: Generated<number>;
    furry_id: number;
    path: string;
};

export type Furry = Selectable<FurryTable>;
export type FurryImage = Selectable<ImageTable>;

declare module "@/libs/database" {
    // oxlint-disable-next-line typescript/consistent-type-definitions -- 数据库声明合并必须使用 interface
    interface DatabaseSchema {
        furimg_furries: FurryTable;
        furimg_aliases: AliasTable;
        furimg_images: ImageTable;
    }
}
