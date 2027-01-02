import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { from, masugrid, parseYaml } from "../scripts/masugrid.ts";
import { fitSample } from "../src/sample.ts";

const sample = (await readFile(join(masugrid, "examples/spec.md"), "utf8")).replace(/^```mermaid\n[^]*?^```\n/gm, "").replace(/^!\[.*\n/gm, "").replace(/\[図: [^\]\n]+\]/g, "図");
const { convert, resolveTheme } = await from("src/index.ts");
const make = async (yaml: string) => {
  const filled = fitSample(sample, await resolveTheme(parseYaml(yaml))), warnings: string[] = [];
  await convert(filled, { theme: "theme.yaml", loadFile: async () => new TextEncoder().encode(yaml), renderDiagrams: async () => [], onWarning: (m: string) => warnings.push(m) });
  return { table: /<section class="revisions">\n\n([^]*?)\n\n<\/section>/.exec(filled)![1]!.split("\n"), warnings };
};

test("改訂履歴の列を変えていないテーマでは、見本は変わらない", async () => {
  const r = await make("name: 見本\n");
  assert.equal(r.table[0], "| 版 | 日付 | 担当 | 改訂内容 |");
  assert.deepEqual(r.warnings, []);
});
test("改訂履歴の列を変えたテーマも、見本に当てられる", async () => {
  const r = await make("name: 見本\nrevisions: { columns: [{ label: No, field: no }, { label: 区分, field: kind }, { label: 変更箇所, field: place }, { label: 内容, field: description }] }\n");
  assert.deepEqual([r.table[0], r.table[2]], ["| No | 区分 | 変更箇所 | 内容 |", "| 1 | 新規 | 全体 | 初版作成 |"]);
  assert.deepEqual(r.warnings, []);
});
test("見本にない項目の列は、空のまま見せる", async () => {
  const r = await make('name: 見本\nrevisions: { columns: [{ label: "確認\\n印", field: column9 }, { label: 内容, field: description }] }\n');
  assert.deepEqual([r.table[0], r.table[2]], ["| 確認<br>印 | 内容 |", "|  | 初版作成 |"]);
  assert.deepEqual(r.warnings, []);
});
test("sections で決めた列も、見本に当てられる", async () => {
  const r = await make("name: 見本\nsections: { revisions: { columns: [{ label: 版, width: 4 }, { label: 承認 }] } }\n");
  assert.deepEqual([r.table[0], r.table[2]], ["| 版 | 承認 |", "| 1.0 |  |"]);
  assert.deepEqual(r.warnings, []);
});
test("テーマが使う変数には、見本の文字を入れる", async () => {
  const r = await make('name: 見本\nheader: { left: "{{system}} {{project_code}} {{ 独自 }}{{my-key}}", right: "{{title}}" }\n');
  assert.deepEqual(r.warnings, []);
  const filled = fitSample(sample, await resolveTheme({}), ["表紙 A1: {{system}}", "{{client}}"]);
  assert.match(filled, /^variables:\n  "system": "備品貸出管理システム"\n  project_code/m);
});
