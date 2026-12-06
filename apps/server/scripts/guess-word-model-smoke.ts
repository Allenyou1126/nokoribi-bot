/* oxlint-disable no-console, max-statements, no-await-in-loop -- 模型冒烟脚本按样例顺序验证下载、分档与分块 */

import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import path from "node:path";

import { GuessWordScorer } from "../src/plugins/guess-word/scorer";

/** Python demo / Node 对拍时使用的样例；这里只断言分档与近似分数。 */
const SAMPLES = [
    { word: "苹果", text: "今天吃了苹果", score: 74.1 },
    { word: "苹果", text: "苹果", score: 100 },
    { word: "苹果", text: "好吃", score: 44.4 },
    { word: "苹果", text: "香蕉牛奶", score: 44.6 },
    { word: "苹果", text: "苹果手机真好用", score: 73.1 },
    { word: "苹果", text: "我买了一个苹果", score: 72.8 },
    { word: "猫娘", text: "群友都是猫娘", score: 76.5 },
    { word: "猫娘", text: "我是猫", score: 64.1 },
    { word: "猫娘", text: "今天天气不错", score: 31 },
    { word: "下雨", text: "外面下雨了", score: 82 },
    { word: "下雨", text: "记得带伞", score: 62.3 },
    { word: "下雨", text: "太阳好大", score: 41.2 },
    { word: "开团", text: "今晚开团", score: 79 },
    { word: "开团", text: "打游戏", score: 44 },
    { word: "斯诺克", text: "斯诺克比赛", score: 85.8 },
    { word: "斯诺克", text: "打台球", score: 34 },
    { word: "内幕", text: "有什么内幕消息", score: 74.1 },
    { word: "内幕", text: "我不知道", score: 49 },
    { word: "一生", text: "这一生很短", score: 71.7 },
    { word: "一生", text: "一辈子很长", score: 62.1 },
] as const;

const LONG_TEXT = `今天晚上群里有活动，大家记得来参加。${"猫娘表情包又更新了，群友都在发。".repeat(56)}`;

function tier(score: number): "none" | "eye" | "idea" | "fire" {
    if (score < 50) {
        return "none";
    }
    if (score < 60) {
        return "eye";
    }
    if (score < 70) {
        return "idea";
    }
    return "fire";
}

async function main(): Promise<void> {
    const modelDir =
        process.env.GUESS_WORD_MODEL_DIR ??
        path.join(tmpdir(), "guess-word-model");
    const scorer = new GuessWordScorer({ modelDir });

    await scorer.initialize();
    await scorer.ensureReady();

    const batchVectors = await scorer.embedWords(["苹果", "香蕉"]);
    assert.equal(batchVectors.length, 2);
    for (const vector of batchVectors) {
        assert.ok(vector instanceof Float32Array);
        assert.equal(vector.length, 512);
        let length = 0;
        for (const value of vector) {
            length += value * value;
        }
        assert.ok(
            Math.abs(Math.sqrt(length) - 1) < 1e-4,
            "embedWords must return normalized vectors"
        );
    }

    const rounds = new Map<string, Awaited<ReturnType<typeof scorer.newRound>>>();
    for (const sample of SAMPLES) {
        let round = rounds.get(sample.word);
        if (round === undefined) {
            round = await scorer.newRound(sample.word);
            rounds.set(sample.word, round);
        }
        const score = await round.score(sample.text);
        assert.ok(
            Math.abs(score - sample.score) <= 1,
            `${sample.word} / ${sample.text}: expected ~${sample.score}, got ${score}`
        );
        assert.equal(tier(score), tier(sample.score));
        const feedback = await round.feedback(sample.text);
        if (sample.score < 50) {
            assert.equal(feedback, null);
        } else {
            assert.ok(feedback?.includes(`（答案是${[...sample.word].length}个字）`));
            assert.ok(feedback?.includes(score.toFixed(1)));
        }
    }

    const longRounds = new Map<
        string,
        Awaited<ReturnType<typeof scorer.newRound>>
    >();
    let longRound = longRounds.get("猫娘");
    if (longRound === undefined) {
        longRound = await scorer.newRound("猫娘");
        longRounds.set("猫娘", longRound);
    }
    const longScore = await longRound.score(LONG_TEXT);
    assert.ok(
        longScore >= 45 && longScore <= 52,
        `914-char message should use overflow chunks, got ${longScore}`
    );
    assert.ok(
        tier(longScore) === "none" || tier(longScore) === "eye",
        `long message tier should be none or eye, got ${tier(longScore)}`
    );

    let maxGap = 0;
    let lastTick = performance.now();
    const lagTimer = setInterval(() => {
        const now = performance.now();
        maxGap = Math.max(maxGap, now - lastTick);
        lastTick = now;
    }, 1);
    try {
        await longRound.score(LONG_TEXT);
    } finally {
        clearInterval(lagTimer);
    }
    console.log(`Event loop max gap during long score: ${maxGap.toFixed(1)}ms`);
    assert.ok(
        maxGap < 25,
        `Scoring blocked the event loop for ${maxGap.toFixed(1)}ms`
    );

    const again = await scorer.newRound("苹果");
    assert.equal(await again.score("苹果"), 100);

    await scorer.dispose();
    console.log("guess-word model smoke test passed");
}

await main();
