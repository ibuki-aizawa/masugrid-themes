// 投稿の検査。GitHub Actions の、読み取りの権限しかない所で動かす。
// 投稿の中身は GITHUB_EVENT_PATH の JSON から読み、結果はファイルに書く。記録(ログ)には投稿の文字を出さない。
// 使い方: node scripts/check-submission.ts <結果を置くフォルダー>
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { idProblem, textProblem } from "../src/check.ts";
import { metaYaml, parseSubmission } from "../src/submission.ts";
import { from, isMain, parseYaml } from "./masugrid.ts";
import { SampleError, withRenderer } from "./render.ts";
import { check, checkYaml, readThemes } from "./themes.ts";

export type Result = { ok: boolean; problems: string[]; pages: [number, number]; total: number; texts: string[] };

const { resolveTheme, builtinThemes, SpecError } = await from("src/index.ts");

/** 基にしたテーマから変えた言葉。社名や宣伝が入りやすいので、承認する人に見せる */
async function changedTexts(yaml: string, theme: any): Promise<string[]> {
  const base = await resolveTheme((parseYaml(yaml, { schema: "failsafe" }) as any).extends, async () => { throw new Error(); });
  const out: string[] = [];
  const walk = (a: any, b: any, path: string) => {
    if (typeof a === "object" && a) for (const k of Object.keys(a)) walk(a[k], b?.[k], `${path}.${k}`);
    else if (a !== b) out.push(`${path}: ${a}`);
  };
  for (const k of ["labels", "header", "footer", "list"]) walk(theme[k], base[k], k);
  walk(theme.cover.approval, base.cover.approval, "cover.approval");
  return out;
}

export async function checkSubmission(event: any): Promise<{ result: Result; png?: Uint8Array }> {
  const problems: string[] = [];
  const no = (): { result: Result } => ({ result: { ok: false, problems, pages: [1, 1], total: 0, texts: [] } });
  const s = parseSubmission(String(event.issue?.body ?? ""), String(event.issue?.user?.login ?? ""));
  if (!s) { problems.push("投稿フォームの形が変わっていて、読み取れません。見出し(### の行)を消さずに、もう一度送ってください"); return no(); }

  if (!s.agreed) problems.push("「確認」の3つ全部にチェックを入れてください");
  const badId = idProblem(s.id);
  if (badId) problems.push(`英数字の名前: ${badId}`);
  for (const [key, label] of [["name", "テーマの名前"], ["summary", "説明"], ["use", "向く文書"]] as const) {
    const bad = textProblem(key, s[key]);
    if (bad) problems.push(`${label}: ${bad}`);
  }
  const listed = await readThemes();
  const fold = (v: string) => v.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
  if (listed.some((t) => t.id === s.id) || Object.hasOwn(builtinThemes, s.id)) problems.push("英数字の名前: 同じ名前のテーマがあります。別の名前にしてください");
  if ([...listed.map((t) => t.name), ...Object.keys(builtinThemes)].some((n) => fold(n) === fold(s.name))) problems.push("テーマの名前: 同じ名前のテーマがあります。別の名前にしてください");
  const theme = await checkYaml(s.yaml).catch((e: Error) => { problems.push(`テーマの YAML: ${e.message}`); });
  if (theme && theme.name !== s.name) problems.push("テーマの名前: YAML の name と同じにしてください");
  if (problems.length || !theme) return no();

  const drawn = await withRenderer((render) => render(s.yaml, theme)).catch((e: Error) => {
    // 道具の失敗は投稿のせいではないので、そのまま止める
    if (!(e instanceof SampleError || e instanceof SpecError)) throw e;
    problems.push(`サンプルづくり: ${e.message}`);
  });
  if (!drawn) return no();
  // 載せるときと同じ検査を、作られる meta.yaml ごと通す
  await check(s.id, s.yaml, metaYaml(s, drawn.pages));
  return { result: { ok: true, problems, pages: drawn.pages, total: drawn.total, texts: await changedTexts(s.yaml, theme) }, png: drawn.png };
}

if (isMain(import.meta.url)) {
  const out = process.argv[2]!;
  const { result, png } = await checkSubmission(JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH!, "utf8")));
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "result.json"), JSON.stringify(result));
  if (png) await writeFile(join(out, "preview.png"), png);
  console.log(result.ok ? "検査を通りました" : `直す所が ${result.problems.length} つあります`);
}
