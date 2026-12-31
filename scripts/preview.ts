// 見本の画像を作り直す。Masugrid で変換し、LibreOffice で印刷した形にして、meta.yaml の pages の2ページを並べる。
// 使い方: npm run preview [テーマの名前…]   Chrome、soffice、pdftoppm が要る
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { from, masugrid, puppeteer, root } from "./masugrid.ts";
import { readThemes } from "./themes.ts";

const run = promisify(execFile);
const { convertFile } = await from("src/node.ts");
const only = process.argv.slice(2);
const noSandbox = process.getuid?.() === 0;
// 日本の Windows のフォントがない環境でも、字幅の近い IPA ゴシックで見本を作る。明朝の代わりがなければ、build.ts がその旨を書く
const fonts = join(await mkdtemp(join(tmpdir(), "preview-fonts-")), "fonts.conf");
await writeFile(fonts, `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><include>/etc/fonts/fonts.conf</include>${
  [["ＭＳ ゴシック", "IPAGothic"], ["BIZ UDゴシック", "IPAGothic"], ["ＭＳ 明朝", "IPAGothic"], ["BIZ UDPゴシック", "IPAPGothic"]].map(([name, use]) => `<match><test name="family"><string>${name}</string></test><edit name="family" mode="assign" binding="same"><string>${use}</string></edit></match>`).join("")}</fontconfig>`);
process.env.FONTCONFIG_FILE = fonts;
const sample = await readFile(join(masugrid, "examples/spec.md"), "utf8");
const browser = await (await puppeteer()).launch({ args: noSandbox ? ["--no-sandbox"] : [] });
try {
  await Promise.all((await readThemes()).filter((t) => !only.length || only.includes(t.id)).map(async (t) => {
    const dir = await mkdtemp(join(tmpdir(), `preview-${t.id}-`));
    const warnings: string[] = [];
    await writeFile(join(dir, "a.xlsx"), await convertFile(sample, {
      baseDir: join(masugrid, "examples"), theme: join(root, "themes", t.id, "theme.yaml"), browser: { noSandbox }, onWarning: (m: string) => warnings.push(m),
    }));
    if (warnings.length) throw new Error(`${t.id}: ${warnings.join("、")}`);
    await run("soffice", ["--headless", `-env:UserInstallation=file://${dir}/lo`, "--convert-to", "pdf", "--outdir", dir, join(dir, "a.xlsx")]);
    await run("pdftoppm", ["-r", "110", "-png", join(dir, "a.pdf"), join(dir, "p")]);
    const pages = (await readdir(dir)).filter((f) => /^p-\d+\.png$/.test(f)).sort();
    const images = await Promise.all(t.pages.map(async (n) => {
      if (!pages[n - 1]) throw new Error(`${t.id}: ${n} ページ目がありません(全 ${pages.length} ページ)`);
      return `<img src="data:image/png;base64,${(await readFile(join(dir, pages[n - 1]!))).toString("base64")}">`;
    }));
    const page = await browser.newPage();
    await page.setViewport({ width: 2000, height: 2000 });
    const direction = t.theme.page.orientation === "landscape" ? "column" : "row";
    await page.setContent(`<style>body{margin:0}main{display:inline-flex;flex-direction:${direction};gap:16px;padding:16px;background:#c3ced7}img{display:block}</style><main>${images.join("")}</main>`);
    await (await page.$("main"))!.screenshot({ path: join(root, "themes", t.id, "preview.png") });
    await page.close();
    console.log(`${t.id}: 全 ${pages.length} ページ`);
  }));
} finally {
  await browser.close();
}
