// 投稿の検査。GitHub Actions の、読み取りの権限しかない所で動かす。
// 投稿の中身は GITHUB_EVENT_PATH の JSON から読み、結果はファイルに書く。記録(ログ)には投稿の文字を出さない。
// 使い方: node scripts/check-submission.ts <結果を置くフォルダー>
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { idProblem, textProblem } from "../src/check.ts";
import { CONSENTS, metaYaml, parseSubmission } from "../src/submission.ts";
import { TEMPLATE, TEMPLATE_LIMITS, type Cleaned } from "../src/template.ts";
import { from, isMain, parseYaml } from "./masugrid.ts";
import { SampleError, withRenderer, type Render } from "./render.ts";
import { checkTemplate, readPackage } from "./template.ts";
import { check, checkYaml, readThemes } from "./themes.ts";

export type Result = { ok: boolean; problems: string[]; pages: [number, number]; total: number; texts: string[]; template?: Pick<Cleaned, "texts" | "images" | "removed"> };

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

export type Download = (url: string) => Promise<Uint8Array | undefined>;

/** 投稿に添えられた zip を受け取る。GitHub の外へは行かず、大きすぎるものは途中でやめる。もうないものは undefined */
export const download: Download = async (url) => {
  const ours = (u: string) => { const { protocol, hostname } = new URL(u); return protocol === "https:" && (hostname === "github.com" || hostname.endsWith(".githubusercontent.com")); };
  for (let hop = 0; hop < 5; hop++) {
    if (!ours(url)) throw new Error("添えられたファイルの場所が GitHub の外です");
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(60_000), headers: { "user-agent": "masugrid-themes" } });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { url = new URL(r.headers.get("location")!, url).href; continue; }
    if (r.status === 404 || r.status === 410) return undefined;
    if (!r.ok || !r.body) throw new Error(`添えられたファイルを受け取れません: ${r.status}`);
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const p of r.body) { parts.push(p); size += p.length; if (size > TEMPLATE_LIMITS.zip) break; } // 大きさは、読む側が断る
    return new Uint8Array(Buffer.concat(parts));
  }
  throw new Error("添えられたファイルの場所が定まりません");
};

export async function checkSubmission(event: any, get: Download = download, draw: Render = (...args) => withRenderer((render) => render(...args))): Promise<{ result: Result; png?: Uint8Array; yaml?: string; template?: Uint8Array }> {
  const problems: string[] = [];
  const no = (): { result: Result } => ({ result: { ok: false, problems, pages: [1, 1], total: 0, texts: [] } });
  const s = parseSubmission(String(event.issue?.body ?? ""), String(event.issue?.user?.login ?? ""));
  if (!s) { problems.push("投稿フォームの形が変わっていて、読み取れません。見出し(### の行)を消さずに、もう一度送ってください"); return no(); }

  if (!s.agreed) problems.push(`「確認」の${CONSENTS}つ全部にチェックを入れてください`);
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

  // zip を添えた投稿では、zip の中の theme.yaml を使う
  let yaml = s.yaml, file: Uint8Array | undefined;
  if (s.zip === "") { problems.push("zip: 欄には、zip を1つだけ添えてください"); return no(); }
  if (s.zip) {
    const data = await get(s.zip);
    try {
      if (!data) throw new Error("添えられたファイルが見つかりません。もう一度添えてください");
      const pack = readPackage(data);
      if (s.yaml && s.yaml.trim() !== pack.yaml.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").trim()) throw new Error("「テーマの YAML」の欄と、zip の theme.yaml の中身が違います。欄を空にするか、そろえてください");
      yaml = `${pack.yaml.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").trimEnd()}\n`;
      file = pack.template;
    } catch (e) { problems.push(`zip: ${(e as Error).message}`); return no(); }
  } else if (!yaml) { problems.push("テーマの YAML: YAML を貼り付けるか、zip を添えてください"); return no(); }
  const theme = await checkYaml(yaml, !!file).catch((e: Error) => { problems.push(`テーマの YAML: ${e.message}`); });
  if (theme && theme.name !== s.name) problems.push("テーマの名前: YAML の name と同じにしてください");
  let template: Cleaned | undefined;
  if (theme && file) try { template = checkTemplate(file, theme); } catch (e) { problems.push(`Excel テンプレート: ${(e as Error).message}`); }
  if (problems.length || !theme) return no();

  const drawn = await draw(yaml, theme, undefined, template).catch((e: Error) => {
    // 道具の失敗は投稿のせいではないので、そのまま止める
    if (!(e instanceof SampleError || e instanceof SpecError)) throw e;
    problems.push(`サンプルづくり: ${e.message}`);
  });
  if (!drawn) return no();
  // 載せるときと同じ検査を、作られる meta.yaml ごと通す
  await check(s.id, yaml, metaYaml(s, drawn.pages), template?.data);
  const shown = template && { texts: template.texts, images: template.images, removed: template.removed };
  return { result: { ok: true, problems, pages: drawn.pages, total: drawn.total, texts: await changedTexts(yaml, theme), ...(shown && { template: shown }) }, png: drawn.png, ...(s.zip && { yaml }), template: template?.data };
}

if (isMain(import.meta.url)) {
  const out = process.argv[2]!;
  const { result, png, yaml, template } = await checkSubmission(JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH!, "utf8")));
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "result.json"), JSON.stringify(result));
  if (png) await writeFile(join(out, "preview.png"), png);
  if (yaml) await writeFile(join(out, "theme.yaml"), yaml);
  if (template) await writeFile(join(out, TEMPLATE), template);
  console.log(result.ok ? "検査を通りました" : `直す所が ${result.problems.length} つあります`);
}
