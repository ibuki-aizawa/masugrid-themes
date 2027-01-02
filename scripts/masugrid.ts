// テーマの検査とサンプルづくりには、Masugrid 本体をそのまま使う。
// このフォルダーの中の masugrid/ か、隣の ../masugrid を読む。ほかの場所なら、環境変数 MASUGRID で指定する。
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const root = fileURLToPath(new URL("..", import.meta.url));
const found = [process.env.MASUGRID, join(root, "masugrid"), join(root, "../masugrid")].find((d) => d && existsSync(join(d, "src/index.ts")));
if (!found) throw new Error("Masugrid が見つかりません。README の「手元で組み立てる」を見てください");
export const masugrid = resolve(found);

export const from = async (path: string) => import(pathToFileURL(join(masugrid, path)).href);
export const need = createRequire(join(masugrid, "package.json"));
export const { parse: parseYaml } = await import(pathToFileURL(need.resolve("yaml")).href) as { parse: (text: string, options?: object) => unknown };
export const puppeteer = async () => (await import(pathToFileURL(need.resolve("puppeteer")).href)).default;
export const isMain = (url: string) => process.argv[1] === fileURLToPath(url);
