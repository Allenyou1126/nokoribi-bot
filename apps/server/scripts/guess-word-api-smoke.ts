/* oxlint-disable no-console, max-statements, max-lines, max-lines-per-function, import/max-dependencies -- API 冒烟集中验证鉴权、CRUD、导入与错误码 */

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Hono } from "hono";
import type { Bot } from "qq-official-bot";

import { createApp } from "../src/app";
import { registerAuthSchema } from "../src/libs/auth/schema";
import { issueToken } from "../src/libs/auth/service";
import { initConfig } from "../src/libs/config";
import { closeDatabase, initDatabase } from "../src/libs/database";
import { setupLogger } from "../src/libs/logger";
import { registerGuessWordApi } from "../src/plugins/guess-word/api";
import {
    GuessWordStore,
    registerGuessWordSchema,
} from "../src/plugins/guess-word/store";
import { api } from "../src/routes/api";

const APP_ID = "guess-word-api-app";
const OWNER_OPENID = "owner-openid";
const MEMBER_OPENID = "member-openid";
const GROUP_ID = "group-openid";

type RequestOptions = {
    readonly method?: string;
    readonly token?: string;
    readonly body?: unknown;
    readonly rawBody?: string;
};

function request(
    app: Hono,
    pathname: string,
    options: RequestOptions = {}
): Promise<Response> {
    const headers = new Headers();
    if (options.token !== undefined) {
        headers.set("Authorization", `Bearer ${options.token}`);
    }
    let body: string | undefined;
    if (options.rawBody !== undefined) {
        headers.set("Content-Type", "application/json");
        body = options.rawBody;
    } else if (options.body !== undefined) {
        headers.set("Content-Type", "application/json");
        body = JSON.stringify(options.body);
    }
    return app.request(pathname, {
        method: options.method ?? "GET",
        headers,
        body,
    });
}

async function readJson<T>(response: Response): Promise<T> {
    return (await response.json()) as T;
}

function expectStatus(response: Response, expected: number): void {
    assert.equal(
        response.status,
        expected,
        `Expected HTTP ${expected}, got ${response.status}`
    );
}

async function main(): Promise<void> {
    const tempDir = await mkdtemp(path.join(tmpdir(), "guess-word-api-"));
    await writeFile(
        path.join(tempDir, "nokoribi.config.json"),
        JSON.stringify({
            logLevel: "error",
            server: { listen: "127.0.0.1", port: 15997 },
            database: { file: ":memory:" },
            qq: { appId: APP_ID, appSecret: "test-secret" },
            auth: { tokenTtlDays: 90 },
            plugins: {},
        })
    );
    process.chdir(tempDir);

    await initConfig();
    setupLogger();
    const database = await initDatabase();
    registerAuthSchema(database.schemas);
    registerGuessWordSchema(database.schemas);
    await database.migrate();

    const store = new GuessWordStore(database.db);
    const changedBanks: string[] = [];
    registerGuessWordApi(api, {
        store,
        onBankChanged: (bankId) => {
            changedBanks.push(bankId);
        },
    });
    const app = createApp({} as unknown as Bot);

    const owner = await issueToken(database.db, {
        appId: APP_ID,
        openid: OWNER_OPENID,
        ttlDays: 90,
    });
    const member = await issueToken(database.db, {
        appId: APP_ID,
        openid: MEMBER_OPENID,
        ttlDays: 90,
    });
    await database.db
        .insertInto("auth_user_roles")
        .values({
            user_id: owner.user.id,
            role: "guess-word",
            granted_by: null,
            granted_at: new Date().toISOString(),
        })
        .execute();

    const basePath = "/api/guess-word/banks";

    expectStatus(await request(app, basePath), 401);
    expectStatus(await request(app, basePath, { token: member.token }), 403);
    expectStatus(await request(app, basePath, { token: owner.token }), 200);

    expectStatus(
        await request(app, basePath, {
            method: "POST",
            token: owner.token,
            body: { name: " ", words: ["苹果"] },
        }),
        400
    );
    expectStatus(
        await request(app, basePath, {
            method: "POST",
            token: owner.token,
            body: { name: "HSK", words: ["一".repeat(65)] },
        }),
        400
    );

    const created = await request(app, basePath, {
        method: "POST",
        token: owner.token,
        body: {
            name: "HSK",
            words: ["苹果", "香蕉"],
            isHintBank: true,
        },
    });
    expectStatus(created, 201);
    const createdBank = await readJson<{
        id: string;
        name: string;
        words: string[];
        isHintBank: boolean;
    }>(created);
    assert.equal(createdBank.name, "HSK");
    assert.deepEqual(createdBank.words, ["苹果", "香蕉"]);
    assert.equal(createdBank.isHintBank, true);
    assert.ok(changedBanks.includes(createdBank.id));

    const list = await request(app, basePath, { token: owner.token });
    const listBody = await readJson<{
        banks: { id: string; wordCount: number; usedByGroups: number }[];
    }>(list);
    assert.equal(listBody.banks.length, 1);
    assert.equal(listBody.banks[0].wordCount, 2);
    assert.equal(listBody.banks[0].usedByGroups, 0);

    const detail = await request(app, `${basePath}/${createdBank.id}`, {
        token: owner.token,
    });
    expectStatus(detail, 200);
    const detailBody = await readJson<{ words: string[] }>(detail);
    assert.deepEqual(detailBody.words, ["苹果", "香蕉"]);

    const updated = await request(app, `${basePath}/${createdBank.id}`, {
        method: "PUT",
        token: owner.token,
        body: { words: ["苹果", "香蕉", "橘子"] },
    });
    expectStatus(updated, 200);
    const updatedBank = await readJson<{
        words: string[];
        isHintBank: boolean;
    }>(updated);
    assert.deepEqual(
        updatedBank.words,
        ["苹果", "香蕉", "橘子"].toSorted()
    );
    assert.equal(updatedBank.isHintBank, true, "word update keeps the flag");
    assert.equal(
        changedBanks.filter((bankId) => bankId === createdBank.id).length,
        2
    );

    const hintOff = await request(app, `${basePath}/${createdBank.id}`, {
        method: "PUT",
        token: owner.token,
        body: { isHintBank: false },
    });
    expectStatus(hintOff, 200);
    const hintOffBank = await readJson<{ isHintBank: boolean }>(hintOff);
    assert.equal(hintOffBank.isHintBank, false);
    const listAfterHintOff = await readJson<{
        banks: { id: string; isHintBank: boolean }[];
    }>(await request(app, basePath, { token: owner.token }));
    assert.equal(
        listAfterHintOff.banks.find((bank) => bank.id === createdBank.id)
            ?.isHintBank,
        false
    );

    const splitImport = await request(app, `${basePath}/import`, {
        method: "POST",
        token: owner.token,
        body: {
            mode: "split",
            data: {
                成语: ["一鸣惊人"],
                聊天: ["开团", "猫娘"],
            },
        },
    });
    expectStatus(splitImport, 200);
    const splitBody = await readJson<{
        banks: { id: string; name: string }[];
    }>(
        splitImport
    );
    assert.deepEqual(
        splitBody.banks.map((bank) => bank.name).toSorted(),
        ["聊天", "成语"].toSorted()
    );
    for (const bank of splitBody.banks) {
        assert.ok(changedBanks.includes(bank.id));
    }

    const mergeImport = await request(app, `${basePath}/import`, {
        method: "POST",
        token: owner.token,
        body: {
            mode: "merge",
            name: "合并库",
            data: {
                A: ["甲"],
                B: ["乙", "甲"],
            },
        },
    });
    expectStatus(mergeImport, 200);
    const merged = await readJson<{ banks: { name: string }[] }>(mergeImport);
    assert.equal(merged.banks[0].name, "合并库");
    const mergedList = await readJson<{
        banks: { name: string; wordCount: number }[];
    }>(await request(app, basePath, { token: owner.token }));
    assert.equal(
        mergedList.banks.find((bank) => bank.name === "合并库")?.wordCount,
        2
    );

    const overwrite = await request(app, `${basePath}/import`, {
        method: "POST",
        token: owner.token,
        body: { mode: "split", data: { HSK: ["只有"] } },
    });
    expectStatus(overwrite, 200);
    const hskDetail = await readJson<{
        words: string[];
        isHintBank: boolean;
    }>(
        await request(app, `${basePath}/${createdBank.id}`, {
            token: owner.token,
        })
    );
    assert.deepEqual(hskDetail.words, ["只有"]);
    assert.equal(
        hskDetail.isHintBank,
        false,
        "import overwrite must preserve the hint-bank flag"
    );

    await store.addGroupBank(GROUP_ID, createdBank.id);
    const inUseList = await readJson<{
        banks: { id: string; usedByGroups: number }[];
    }>(await request(app, basePath, { token: owner.token }));
    assert.equal(
        inUseList.banks.find((bank) => bank.id === createdBank.id)
            ?.usedByGroups,
        1
    );
    expectStatus(
        await request(app, `${basePath}/${createdBank.id}`, {
            method: "DELETE",
            token: owner.token,
        }),
        409
    );
    expectStatus(
        await request(app, `${basePath}/${createdBank.id}`, {
            method: "PUT",
            token: owner.token,
            body: { words: [] },
        }),
        400
    );

    await store.removeGroupBank(GROUP_ID, createdBank.id);
    expectStatus(
        await request(app, `${basePath}/${createdBank.id}`, {
            method: "DELETE",
            token: owner.token,
        }),
        204
    );
    expectStatus(
        await request(app, `${basePath}/${createdBank.id}`, {
            token: owner.token,
        }),
        404
    );
    expectStatus(
        await request(app, `${basePath}/unknown`, {
            method: "DELETE",
            token: owner.token,
        }),
        404
    );
    expectStatus(
        await request(app, `${basePath}/import`, {
            method: "POST",
            token: owner.token,
            body: { mode: "split", data: 42 },
        }),
        400
    );

    await closeDatabase();
    process.chdir(tmpdir());
    await rm(tempDir, { recursive: true, force: true });
    console.log("guess-word API smoke test passed");
}

await main();
