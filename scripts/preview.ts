// 載せているテーマのサンプル画像を作り直す。meta.yaml の pages の2ページを並べる。
// 使い方: npm run preview [テーマの名前…]
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { root } from "./masugrid.ts";
import { withRenderer } from "./render.ts";
import { readThemes } from "./themes.ts";

const only = process.argv.slice(2);
const themes = (await readThemes()).filter((t) => !only.length || only.includes(t.id));
await withRenderer((render) => Promise.all(themes.map(async (t) => {
  const { png, total } = await render(t.yaml, t.theme, t.pages, t.template?.data).catch((e: Error) => { throw new Error(`${t.id}: ${e.message}`); });
  await writeFile(join(root, "themes", t.id, "preview.png"), png);
  console.log(`${t.id}: 全 ${total} ページ`);
})));
