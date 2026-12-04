#!/usr/bin/env node
/* oxlint-disable eslint/no-console -- CLI check writes its result to stderr/stdout. */
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const [modulePath, configPath] = process.argv.slice(2);
if (modulePath === undefined || configPath === undefined) {
    console.error(
        "usage: check-config.mjs <config-module.mjs> <nokoribi.config.json>"
    );
    process.exit(2);
}

const { ConfigSchema } = await import(pathToFileURL(modulePath).href);
if (ConfigSchema === undefined) {
    console.error(`ConfigSchema is not exported from ${modulePath}.`);
    process.exit(1);
}

const raw = JSON.parse(await readFile(configPath, "utf8"));
const parsed = ConfigSchema.safeParse(raw);
if (!parsed.success) {
    console.error("Generated config is rejected by ConfigSchema:");
    console.error(parsed.error.message);
    process.exit(1);
}

const isPlainObject = (value) =>
    typeof value === "object" && value !== null && !Array.isArray(value);

function compareKeys(path, expected, actual) {
    if (!isPlainObject(expected) || !isPlainObject(actual)) {
        return;
    }

    const expectedKeys = Object.keys(expected).toSorted();
    const actualKeys = Object.keys(actual).toSorted();
    if (JSON.stringify(expectedKeys) !== JSON.stringify(actualKeys)) {
        console.error(`Config key mismatch at ${path}:`);
        console.error(`  schema: ${expectedKeys.join(", ")}`);
        console.error(`  module: ${actualKeys.join(", ")}`);
        process.exit(1);
    }

    for (const key of expectedKeys) {
        compareKeys(`${path}.${key}`, expected[key], actual[key]);
    }
}

compareKeys("config", parsed.data, raw);
console.log("Generated config matches ConfigSchema.");
