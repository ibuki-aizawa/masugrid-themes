import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { from, masugrid } from "../scripts/masugrid.ts";
import { aboutSample, fillRevisions } from "../src/sample.ts";

const sample = fillRevisions((await readFile(join(masugrid, "examples/spec.md"), "utf8")).replace(/^```mermaid\n[^]*?^```\n/gm, "").replace(/^!\[.*\n/gm, "").replace(/\[図: [^\]\n]+\]/g, "図"));
const convert = async (yaml: string) => {
  const { convert } = await from("src/index.ts"), warnings: string[] = [];
  await convert(sample, { theme: "theme.yaml", loadFile: async () => new TextEncoder().encode(yaml), renderDiagrams: async () => [], onWarning: (m: string) => warnings.push(m) });
  return warnings;
};

test("改訂履歴の列を変えたテーマも、見本に当てられる", async () => {
  assert.deepEqual(await convert("name: 見本\nrevisions: { columns: [{ label: 区分, field: kind }, { label: 変更箇所, field: place }, { label: 内容, field: description }] }\n"), []);
});
test("見本にない項目の列は、注意として止めない", async () => {
  const warnings = await convert('name: 見本\nrevisions: { columns: [{ label: "確認\\n印", field: column9 }, { label: 内容, field: description }] }\n');
  assert.equal(warnings.length, 1);
  assert.ok(warnings.every(aboutSample));
  assert.ok(!aboutSample("ほかの注意"));
});
