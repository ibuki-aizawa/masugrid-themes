// themes/ の中を読み、ギャラリーの決まりに合うかを確かめる。
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { from, parseYaml, root } from "./masugrid.ts";

const { resolveTheme, builtinThemes } = await from("src/index.ts");

export type Meta = { name: string; summary: string; use: string; author: string; pages: number[] };
export type Entry = Meta & { id: string; yaml: string; theme: any };

const MAX_BYTES = 20_000;
const MERMAID_THEMES = ["default", "neutral", "dark", "forest", "base"];
// 色、数、フォントの名前だけ。url() や、文字列を閉じて別の指定を足す書き方は通さない
const PLAIN = /^(#[0-9a-f]{3,8}|-?\d+(\.\d+)?(px|pt|em|%)?|[\p{L}\p{N} ,._-]{1,80})$/iu;

/** テーマ1つを確かめる。決まりに合わなければ、直す所を示して止まる */
export async function check(id: string, yaml: string, metaText: string): Promise<Entry> {
  const fail = (m: string): never => { throw new Error(`themes/${id}: ${m}`); };
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(id)) fail("フォルダーの名前は、英小文字で始め、英小文字、数字、- だけの2から40文字にしてください");
  if (Buffer.byteLength(yaml) > MAX_BYTES) fail(`theme.yaml は ${MAX_BYTES / 1000} KB までです`);

  const meta = parseYaml(metaText) as Record<string, unknown> | null;
  if (typeof meta !== "object" || !meta) return fail("meta.yaml に name、summary、use、author、pages を書いてください");
  for (const [key, max] of [["name", 20], ["summary", 60], ["use", 40], ["author", 40]] as const) {
    const v = meta[key];
    if (typeof v !== "string" || !v.trim() || v.length > max || /[\p{Cc}\p{Cf}]/u.test(v)) fail(`meta.yaml の ${key} は、1行で ${max} 文字までの文字にしてください`);
  }
  const { pages } = meta;
  if (!Array.isArray(pages) || pages.length !== 2 || !pages.every((p) => Number.isInteger(p) && p > 0)) fail("meta.yaml の pages には、見本に使うページの番号を2つ書いてください");
  const extra = Object.keys(meta).filter((k) => !["name", "summary", "use", "author", "pages"].includes(k));
  if (extra.length) fail(`meta.yaml に知らない項目があります: ${extra.join("、")}`);

  const own = parseYaml(yaml, { schema: "failsafe" }) as Record<string, any> | null;
  if (typeof own !== "object" || !own || Array.isArray(own)) return fail("theme.yaml に設定がありません");
  if (own.extends !== undefined && !Object.hasOwn(builtinThemes, own.extends)) fail(`extends に書けるのは ${Object.keys(builtinThemes).join("、")} だけです`);
  if (own.excelTemplate !== undefined && own.excelTemplate !== "null") fail("excelTemplate は使えません。ここでは YAML だけのテーマを扱います");
  const theme = await resolveTheme("theme.yaml", async () => new TextEncoder().encode(yaml)).catch((e: Error) => fail(e.message));
  if (!MERMAID_THEMES.includes(theme.mermaid.theme)) fail(`mermaid.theme は ${MERMAID_THEMES.join("、")} のどれかにしてください`);
  for (const [k, v] of Object.entries(theme.mermaid.variables)) if (!/^\w+$/.test(k) || !PLAIN.test(v as string)) fail(`mermaid.variables の ${k} に書けるのは、色、数、フォントの名前だけです`);
  if (theme.name !== meta.name) fail("theme.yaml と meta.yaml の name をそろえてください");
  return { id, yaml, theme, ...(meta as Meta) };
}

export async function readThemes(): Promise<Entry[]> {
  const dirs = (await readdir(join(root, "themes"), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  const order = ["corporate-blue", "minimal", "modern", "formal"];
  const at = (id: string) => (order.indexOf(id) + 1) || order.length + 1;
  dirs.sort((a, b) => at(a) - at(b) || a.localeCompare(b));
  return Promise.all(dirs.map(async (id) => {
    const [yaml, meta] = await Promise.all(["theme.yaml", "meta.yaml"].map((f) => readFile(join(root, "themes", id, f), "utf8")));
    return check(id, yaml!, meta!);
  }));
}
