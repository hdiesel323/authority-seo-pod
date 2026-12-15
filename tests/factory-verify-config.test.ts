import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const isStringArgvList = (value: unknown): value is string[][] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((argv) => Array.isArray(argv) && argv.every((arg) => typeof arg === "string"));

describe("factory verify configuration", () => {
  test("defines non-empty install and verify argv lists", () => {
    const parsed: unknown = JSON.parse(
      readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../.factory/verify.json"), "utf8"),
    );

    assert.ok(typeof parsed === "object" && parsed !== null);
    const config = parsed as { install?: unknown; verify?: unknown };

    assert.ok(isStringArgvList(config.install));
    assert.ok(isStringArgvList(config.verify));
    assert.deepEqual(
      config.verify.find(
        (argv) => argv.length === 3 && argv[0] === "npm" && argv[1] === "run" && argv[2] === "check",
      ),
      ["npm", "run", "check"],
    );
    assert.deepEqual(
      config.verify.find((argv) => argv.length === 2 && argv[0] === "npm" && argv[1] === "test"),
      ["npm", "test"],
    );
  });
});
