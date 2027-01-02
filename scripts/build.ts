// ギャラリーのページと、変換のページが読む一覧(index.json)を dist に作る。
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { REPOSITORY } from "../src/submission.ts";
import { TEMPLATE } from "../src/template.ts";
import { from, masugrid, need, root } from "./masugrid.ts";
import { zipSync } from "./template.ts";
import { readThemes, type Entry } from "./themes.ts";

const out = join(root, "dist");
const themes = await readThemes();
await rm(out, { recursive: true, force: true });
await mkdir(join(out, "themes"), { recursive: true });

const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const ink = (hex: string | null) => (hex ? `#${hex}` : "#FFFFFF");

/** PNG の大きさ。読み込む前に場所を空けておくために使う */
async function pngSize(path: string): Promise<{ width: number; height: number }> {
  const data = await readFile(path).catch(() => { throw new Error(`${path} がありません。npm run preview で作ってください`); });
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

/** サンプルの画像のまわりにある、台紙の色の縁(16px。render.ts で付けている)の割合。暗い画面では切り落として見せる */
const edge = (side: number) => `${(1600 / side).toFixed(3)}%`;

const card = async (t: Entry) => {
  const { page, text, headings: { h1, h2 }, table, sheets } = t.theme;
  const size = await pngSize(join(root, "themes", t.id, "preview.png"));
  const wide = t.template ? t.template.landscape : page.orientation === "landscape";
  const colors = [...new Set([h1.fill ?? h1.color, h1.barColor, h2.fill ?? h2.color, table.headFill, table.stripe, h1.line && h1.lineColor].filter(Boolean))].slice(0, 4);
  return `
    <article class="theme" id="${t.id}">
      <a class="sheet-pair${wide ? " is-wide" : ""}" href="themes/${t.id}/preview.png" aria-label="${esc(t.name)}のサンプルを大きく見る"><img src="themes/${t.id}/preview.png" width="${size.width}" height="${size.height}" style="--edge:${edge(size.height)} ${edge(size.width)}" alt="${esc(t.name)}でサンプルを変換した例。${sheets.cover && t.pages[0] === 1 ? "表紙と本文" : "本文の2ページ"}" loading="lazy"></a>
      <div class="theme-text">
        <h2>${esc(t.name)}${t.template ? '<span class="badge">Excel テンプレート付き</span>' : ""}</h2>
        <p class="summary">${esc(t.summary)}</p>
        <table class="facts">
          <tr><th scope="row">向く文書</th><td>${esc(t.use)}</td></tr>
          <tr><th scope="row">用紙</th><td>A4 ${wide ? "横" : "縦"}、横 ${t.template?.columns ?? page.columns ?? (wide ? 60 : 40)} マス</td></tr>
          <tr><th scope="row">フォント</th><td>${esc(text.font)}、${text.size} ポイント${/明朝|mincho/i.test(text.font) ? "。サンプル画像はゴシック体で代用" : ""}</td></tr>
          <tr><th scope="row">色</th><td class="colors">${colors.map((c) => `<span style="background:${ink(c as string)}"></span>`).join("")}</td></tr>
        </table>
        <div class="buttons">
          <a class="button primary" href="../masugrid/?theme=${t.id}">このテーマで試す</a>
          ${t.template ? `<a class="button" href="themes/${t.id}/${t.id}.zip" download>テーマをダウンロード（zip）</a>` : `<a class="button" href="themes/${t.id}/theme.yaml" download="${t.id}.yaml">YAML をダウンロード</a>`}
        </div>
        <details><summary>YAML の中身を見る</summary><pre class="code" tabindex="0">${esc(t.yaml.trim())}</pre></details>
        <p class="author">作者: ${/^@[\w-]+$/.test(t.author) ? `<a href="https://github.com/${t.author.slice(1)}">${t.author}</a>` : esc(t.author)}<a class="report" href="https://github.com/${REPOSITORY}/issues/new?template=report.yml&amp;theme=${t.id}" aria-label="${esc(t.name)}の問題を報告">問題を報告</a></p>
      </div>
    </article>`;
};

const html = await readFile(join(root, "site/index.html"), "utf8");
const cards = (await Promise.all(themes.map(card))).join("\n");
await writeFile(join(out, "index.html"), html.replace("<!-- themes -->", () => cards).replaceAll("<!-- count -->", String(themes.length)));
for (const f of ["style.css", "og.png"]) await cp(join(root, "site", f), join(out, f));

// ---- 投稿のページ。検査とサンプルづくりは、変換のページと同じ Masugrid の部品を使う

const icon = /^<link rel="icon".*$/m.exec(html)![0];
await writeFile(join(out, "submit.html"), (await readFile(join(root, "site/submit.html"), "utf8")).replace("<!-- icon -->", () => icon));
const { build } = await import(pathToFileURL(need.resolve("esbuild")).href);
// 図を描く Mermaid は大きいので載せない。サンプルから図と画像と、図への参照を外す
const sample = (await readFile(join(masugrid, "examples/spec.md"), "utf8")).replace(/^```mermaid\n[\s\S]*?^```\n/gm, "").replace(/^!\[.*\n/gm, "").replace(/\[図: [^\]\n]+\]/g, "図");
// 投稿のページは、サンプルの変換で注意が出ると YAML のせいだと伝える。本体のサンプルが変わって、どの YAML も通らなくなるのを防ぐ
const { convert } = await from("src/index.ts");
await convert(sample, { renderDiagrams: async () => [], onWarning: (m: string) => { throw new Error(`投稿のページのサンプルを変換できません: ${m}`); } });
const { metafile } = await build({
  absWorkingDir: masugrid, entryPoints: [join(root, "site/submit.ts")], outfile: join(out, "submit.js"), nodePaths: [join(masugrid, "node_modules")], alias: { masugrid },
  define: { SAMPLE: JSON.stringify(sample), LISTED: JSON.stringify(themes.map(({ id, name }) => ({ id, name }))) },
  bundle: true, format: "esm", minify: true, target: ["es2023", "safari16.4"], metafile: true, logLevel: "warning", legalComments: "none",
});
// 明るい画面と暗い画面の切り替えは、変換のページと同じもの。選んだ明るさも、2つのサイトで共通になる
await build({ entryPoints: [join(masugrid, "web/mode.ts")], outfile: join(out, "mode.js"), bundle: true, format: "esm", minify: true, target: ["es2023", "safari16.4"], logLevel: "warning" });
// 更新したあとに、ブラウザーに残った古いものを新しいページで使わないように、中身から決まる版を付けて読む
for (const [page, files] of [["index.html", ["mode.js", "style.css"]], ["submit.html", ["mode.js", "style.css", "submit.js"]]] as const) {
  let linked = await readFile(join(out, page), "utf8");
  for (const name of files) {
    const before = linked, version = createHash("sha256").update(await readFile(join(out, name))).digest("hex").slice(0, 10);
    linked = before.replace(`="${name}"`, `="${name}?v=${version}"`);
    if (linked === before) throw new Error(`${page} が ${name} を読み込んでいません`);
  }
  await writeFile(join(out, page), linked);
}

// まとめて配るライブラリの、著作権の表示とライセンス
const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
const packages = new Set(Object.keys(metafile.inputs).flatMap((f) => /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(f)?.[1] ?? []));
const licenses = await Promise.all([...packages].sort().map(async (dir) => {
  const p = JSON.parse(await readFile(join(masugrid, dir, "package.json"), "utf8"));
  const file = (await readdir(join(masugrid, dir))).find((f) => /^licen[sc]e/i.test(f));
  let text = file && (await readFile(join(masugrid, dir, file), "utf8")).trim();
  if (!text) {
    // 文面を同梱していないものは、README の著作権の表示に MIT の文面を添える
    const notice = /^\s*(Copyright .+)$/im.exec(await readFile(join(masugrid, dir, (await readdir(join(masugrid, dir))).find((f) => /^readme/i.test(f))!), "utf8"))?.[1];
    if (!notice || (p.license ?? p.licenses?.[0]?.type) !== "MIT") throw new Error(`${p.name} のライセンスの文面がありません`);
    text = `${notice.trim()}\n\n${MIT}`;
  }
  return `${p.name} ${p.version}\nライセンス: ${p.license ?? p.licenses?.[0]?.type}\n\n${text}`;
}));
await writeFile(join(out, "licenses.txt"), `\ufeff${[`Masugrid\n\n${(await readFile(join(masugrid, "LICENSE"), "utf8")).trim()}`, ...licenses].join(`\n\n${"=".repeat(78)}\n\n`)}\n`);

for (const { id, yaml, template } of themes) {
  for (const f of ["theme.yaml", "preview.png", ...(template ? [TEMPLATE] : [])]) await cp(join(root, "themes", id, f), join(out, "themes", id, f));
  // CLI で使う人と、Studio で開く人のための zip。Studio のエクスポートと同じ形
  if (template) await writeFile(join(out, "themes", id, `${id}.zip`), zipSync({ [`${id}/theme.yaml`]: new TextEncoder().encode(yaml), [`${id}/${TEMPLATE}`]: template.data }));
}
await cp(join(root, "themes/LICENSE"), join(out, "themes/LICENSE.txt"));
// 変換のページが読む。項目を消したり意味を変えたりするときは format を上げる
await writeFile(join(out, "index.json"), `${JSON.stringify({ format: 1, license: "CC0-1.0", themes: themes.map(({ id, name, summary, author, template }) => ({ id, name, summary, author, ...(template && { template: TEMPLATE }) })) }, null, 1)}\n`);
console.log(`${out}: テーマ ${themes.length} 個、投稿のページの JavaScript ${Math.round(Object.values<any>(metafile.outputs).reduce((n, o) => n + o.bytes, 0) / 1024)} KB`);
