import assert from "node:assert/strict";
import { test } from "node:test";
import { check, readThemes } from "../scripts/themes.ts";

const meta = "name: 見本\nsummary: 説明\nuse: 用途\nauthor: 作者\npages: [1, 2]\n";

test("載せるテーマは、どれも決まりに合う", async () => {
  const themes = await readThemes();
  assert.ok(themes.length >= 4);
  assert.equal(new Set(themes.map((t) => t.name)).size, themes.length);
});
test("決まりに合うテーマは通る", async () => {
  const t = await check("ok", 'name: 見本\nextends: mono\nmermaid:\n  theme: base\n  variables: { primaryColor: "#aabbcc", fontSize: 14px, fontFamily: ＭＳ ゴシック }\n', meta);
  assert.equal(t.theme.headings.h1.fill, "D9D9D9");
});
test("決まりに合わないテーマは、理由を示して止まる", async () => {
  const bad: [string, RegExp, string?, string?][] = [
    ["name: 見本\nextends: ../x.yaml\n", /extends/],
    ["name: 見本\nexcelTemplate: a.xlsx\n", /excelTemplate/],
    ["name: 見本\nheading: 1\n", /heading/],
    ["name: 見本\nmermaid: { theme: base, variables: { primaryColor: \"url(https://example.com/a)\" } }\n", /primaryColor/],
    ["name: 見本\nmermaid: { theme: base, variables: { primaryColor: \"red; } * { color: blue\" } }\n", /primaryColor/],
    ["name: 見本\nmermaid: { theme: evil }\n", /mermaid\.theme/],
    [`name: 見本\n# ${"あ".repeat(7000)}\n`, /20 KB/],
    ["name: 別名\n", /そろえて/],
    ["name: 見本\n", /フォルダー/, meta, "../a"],
    ["name: 見本\n", /summary/, meta.replace("説明", "長".repeat(61))],
    ["name: 見本\n", /知らない項目/, `${meta}url: x\n`],
    ["name: 見本\n", /pages/, meta.replace("[1, 2]", "[1]")],
  ];
  for (const [yaml, message, m = meta, id = "ng"] of bad) await assert.rejects(check(id, yaml, m), message, yaml);
});
