// themes/ の中を読み、ギャラリーの決まりに合うかを確かめる。
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createYamlCheck, idProblem, textProblem, type Meta } from "../src/check.ts";
import { from, parseYaml, root } from "./masugrid.ts";

const { resolveTheme, builtinThemes } = await from("src/index.ts");
export const checkYaml = createYamlCheck({ resolveTheme, builtinThemes, parseYaml });

export type Entry = Meta & { id: string; yaml: string; theme: any };

/** テーマ1つを確かめる。決まりに合わなければ、直す所を示して止まる */
export async function check(id: string, yaml: string, metaText: string): Promise<Entry> {
  const fail = (m: string): never => { throw new Error(`themes/${id}: ${m}`); };
  const badId = idProblem(id);
  if (badId) fail(`フォルダーの名前は、${badId}`);

  const meta = parseYaml(metaText) as Record<string, unknown> | null;
  if (typeof meta !== "object" || !meta) return fail("meta.yaml に name、summary、use、author、pages を書いてください");
  for (const key of ["name", "summary", "use", "author"] as const) {
    const bad = textProblem(key, meta[key]);
    if (bad) fail(`meta.yaml の ${key} は、${bad}`);
  }
  const { pages } = meta;
  if (!Array.isArray(pages) || pages.length !== 2 || !pages.every((p) => Number.isInteger(p) && p > 0)) fail("meta.yaml の pages には、サンプルに使うページの番号を2つ書いてください");
  const extra = Object.keys(meta).filter((k) => !["name", "summary", "use", "author", "pages"].includes(k));
  if (extra.length) fail(`meta.yaml に知らない項目があります: ${extra.join("、")}`);

  const theme = await checkYaml(yaml).catch((e: Error) => fail(e.message));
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
