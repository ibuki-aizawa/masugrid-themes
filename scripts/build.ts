// ギャラリーのページと、変換のページが読む一覧(index.json)を dist に作る。
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { root } from "./masugrid.ts";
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

const card = async (t: Entry) => {
  const { page, text, headings: { h1, h2 }, table, sheets } = t.theme;
  const size = await pngSize(join(root, "themes", t.id, "preview.png"));
  const wide = page.orientation === "landscape";
  const colors = [...new Set([h1.fill ?? h1.color, h1.barColor, h2.fill ?? h2.color, table.headFill, table.stripe, h1.line && h1.lineColor].filter(Boolean))].slice(0, 4);
  return `
    <article class="theme" id="${t.id}">
      <a class="sheet-pair${wide ? " is-wide" : ""}" href="themes/${t.id}/preview.png" aria-label="${esc(t.name)}の見本を大きく見る"><img src="themes/${t.id}/preview.png" width="${size.width}" height="${size.height}" alt="${esc(t.name)}で見本を変換した例。${sheets.cover && t.pages[0] === 1 ? "表紙と本文" : "本文の2ページ"}" loading="lazy"></a>
      <div class="theme-text">
        <h2>${esc(t.name)}</h2>
        <p class="summary">${esc(t.summary)}</p>
        <table class="facts">
          <tr><th scope="row">向く文書</th><td>${esc(t.use)}</td></tr>
          <tr><th scope="row">用紙</th><td>A4 ${wide ? "横" : "縦"}、横 ${page.columns ?? (wide ? 60 : 40)} マス</td></tr>
          <tr><th scope="row">文字</th><td>${esc(text.font)}、${text.size} ポイント${/明朝|mincho/i.test(text.font) ? "。見本の画像はゴシック体で代用" : ""}</td></tr>
          <tr><th scope="row">色</th><td class="colors">${colors.map((c) => `<span style="background:${ink(c as string)}"></span>`).join("")}</td></tr>
        </table>
        <div class="buttons">
          <a class="button primary" href="../masugrid/?theme=${t.id}">このテーマで試す</a>
          <a class="button" href="themes/${t.id}/theme.yaml" download="${t.id}.yaml">YAML をダウンロード</a>
        </div>
        <details><summary>YAML の中身を見る</summary><pre class="code" tabindex="0">${esc(t.yaml.trim())}</pre></details>
        <p class="author">作者: ${esc(t.author)}</p>
      </div>
    </article>`;
};

const html = await readFile(join(root, "site/index.html"), "utf8");
const cards = (await Promise.all(themes.map(card))).join("\n");
await writeFile(join(out, "index.html"), html.replace("<!-- themes -->", () => cards).replaceAll("<!-- count -->", String(themes.length)));
await cp(join(root, "site/style.css"), join(out, "style.css"));
for (const { id } of themes) for (const f of ["theme.yaml", "preview.png"]) await cp(join(root, "themes", id, f), join(out, "themes", id, f));
await cp(join(root, "themes/LICENSE"), join(out, "themes/LICENSE.txt"));
// 変換のページが読む。項目を消したり意味を変えたりするときは format を上げる
await writeFile(join(out, "index.json"), `${JSON.stringify({ format: 1, license: "CC0-1.0", themes: themes.map(({ id, name, summary, author }) => ({ id, name, summary, author })) }, null, 1)}\n`);
console.log(`${out}: テーマ ${themes.length} 個`);
