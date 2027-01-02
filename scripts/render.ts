// サンプルの画像を作る。Masugrid で変換し、LibreOffice で印刷した形にして、2ページを並べる。Chrome、soffice、pdftoppm が要る
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fitSample } from "../src/sample.ts";
import { TEMPLATE, type Cleaned } from "../src/template.ts";
import { from, masugrid, puppeteer } from "./masugrid.ts";

const run = (command: string, args: string[]) => promisify(execFile)(command, args, { timeout: 180_000, killSignal: "SIGKILL" });
const noSandbox = process.getuid?.() === 0;

/** テーマのほうを直せば済む失敗 */
export class SampleError extends Error {}

export type Rendered = { png: Uint8Array; total: number; pages: [number, number] };
export type Render = (yaml: string, theme: any, pages?: number[], template?: Pick<Cleaned, "data" | "texts">) => Promise<Rendered>;

/** サンプルの画像を作る道具を用意し、使い終わったら片付ける。pages を省くと、最初のページと、表のある本文のページを選ぶ */
export async function withRenderer<T>(use: (render: Render) => Promise<T>): Promise<T> {
  const { convertFile } = await from("src/node.ts");
  const work = await mkdtemp(join(tmpdir(), "preview-"));
  // 日本の Windows のフォントがない環境でも、字幅の近い IPA ゴシックでサンプルを作る。明朝の代わりがなければ、build.ts がその旨を書く
  const fonts = join(work, "fonts.conf");
  await writeFile(fonts, `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><include>/etc/fonts/fonts.conf</include>${
    [["ＭＳ ゴシック", "IPAGothic"], ["BIZ UDゴシック", "IPAGothic"], ["ＭＳ 明朝", "IPAGothic"], ["BIZ UDPゴシック", "IPAPGothic"]].map(([name, use]) => `<match><test name="family"><string>${name}</string></test><edit name="family" mode="assign" binding="same"><string>${use}</string></edit></match>`).join("")}</fontconfig>`);
  process.env.FONTCONFIG_FILE = fonts;
  const sample = await readFile(join(masugrid, "examples/spec.md"), "utf8");
  const browser = await (await puppeteer()).launch({ args: noSandbox ? ["--no-sandbox"] : [] });
  try {
    return await use(async (yaml, theme, wanted, template) => {
      const dir = await mkdtemp(join(work, "theme-"));
      const file = join(dir, "theme.yaml"), warnings: string[] = [];
      await writeFile(file, yaml);
      if (template) await writeFile(join(dir, TEMPLATE), template.data);
      await writeFile(join(dir, "a.xlsx"), await convertFile(fitSample(sample, theme, template?.texts), {
        baseDir: join(masugrid, "examples"), theme: file, browser: { noSandbox }, onWarning: (m: string) => { warnings.push(m); },
      }));
      if (warnings.length) throw new SampleError(`サンプルを変換すると、注意が出ます。\n${warnings.join("\n")}`);
      await run("soffice", ["--headless", `-env:UserInstallation=file://${dir}/lo`, "--convert-to", "pdf", "--outdir", dir, join(dir, "a.xlsx")]);
      await run("pdftoppm", ["-r", "110", "-png", join(dir, "a.pdf"), join(dir, "p")]);
      const files = (await readdir(dir)).filter((f) => /^p-\d+\.png$/.test(f)).sort();
      if (!files.length) throw new SampleError("サンプルを印刷した形にできません");
      const { cover, revisions, toc } = theme.sheets;
      const pages = (wanted ?? [1, Math.min(files.length, 3 + [cover, revisions, toc].filter(Boolean).length)]) as [number, number];
      const images = await Promise.all(pages.map(async (n) => {
        if (!files[n - 1]) throw new Error(`${n} ページ目がありません(全 ${files.length} ページ)`);
        return `<img src="data:image/png;base64,${(await readFile(join(dir, files[n - 1]!))).toString("base64")}">`;
      }));
      const page = await browser.newPage();
      await page.setViewport({ width: 2000, height: 2000 });
      const wide = (data: Uint8Array) => Buffer.from(data).readUInt32BE(16) > Buffer.from(data).readUInt32BE(20);
      const direction = wide(await readFile(join(dir, files[pages[1] - 1]!))) ? "column" : "row";
      await page.setContent(`<style>body{margin:0}main{display:inline-flex;flex-direction:${direction};gap:16px;padding:16px;background:#c3ced7}img{display:block}</style><main>${images.join("")}</main>`);
      const png = await (await page.$("main"))!.screenshot();
      await page.close();
      return { png, total: files.length, pages };
    });
  } finally {
    await browser.close();
    await rm(work, { recursive: true, force: true });
  }
}
