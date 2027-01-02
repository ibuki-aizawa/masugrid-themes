// 検査の結果を投稿者に知らせ、通っていれば、掲載の依頼(pull request)を作る。
// 書き込みの権限を持つので、ライブラリは入れず、投稿の中身は文字として運ぶだけにする。
// 使い方: node scripts/propose.ts <check-submission.ts の結果のフォルダー>
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { metaYaml, parseSubmission, quote } from "../src/submission.ts";
import type { Result } from "./check-submission.ts";

const MAX_PNG = 5_000_000, MAX_YAML = 20_000, MAX_XLSX = 2_000_000; // src/check.ts、src/template.ts と同じ
const PNG = Buffer.from("89504e470d0a1a0a", "hex"), ZIP = Buffer.from("504b0304", "hex");
/** yaml と template は、zip を添えた投稿だけにある。中身は検査の側が確かめ、作り直したもの */
type Checked = { result: Result; png?: Buffer; yaml?: string; template?: Buffer };

export type Api = (method: string, path: string, body?: object) => Promise<any>;

export function githubApi(token: string, base = "https://api.github.com"): Api {
  return async (method, path, body) => {
    const r = await fetch(`${base}${path}`, {
      method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "masugrid-themes" },
    });
    if (!r.ok) throw Object.assign(new Error(`${method} ${path}: ${r.status}`), { status: r.status });
    return r.status === 204 ? undefined : r.json();
  };
}

/** 検査の結果を読む。形が違うものは、検査が終わらなかったとみなす */
export async function readResult(dir: string): Promise<Checked | undefined> {
  const maybe = (name: string) => readFile(join(dir, name)).catch((e) => { if (e.code !== "ENOENT") throw e; return undefined; });
  try {
    const r = JSON.parse(await readFile(join(dir, "result.json"), "utf8"));
    const texts = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");
    if (typeof r.ok !== "boolean" || !texts(r.problems) || !texts(r.texts)) return undefined;
    if (!r.ok) return { result: r };
    if (!Number.isInteger(r.total) || !Array.isArray(r.pages) || r.pages.length !== 2 || !r.pages.every((p: unknown) => Number.isInteger(p) && (p as number) > 0)) return undefined;
    const png = await readFile(join(dir, "preview.png"));
    if (png.length > MAX_PNG || !png.subarray(0, 8).equals(PNG)) return undefined;
    const yaml = await maybe("theme.yaml"), template = await maybe("template.xlsx"), { template: shown } = r;
    if (yaml && yaml.length > MAX_YAML) return undefined;
    if (!template !== !shown || (template && (!yaml || template.length > MAX_XLSX || !template.subarray(0, 4).equals(ZIP) || !texts(shown.texts) || !texts(shown.images) || !texts(shown.removed)))) return undefined;
    return { result: r, png, ...(yaml && { yaml: new TextDecoder("utf-8", { fatal: true }).decode(yaml) }), ...(template && { template }) };
  } catch { return undefined; }
}

/** Excel テンプレートの中身。開かなくても、公開されるものを全部確かめられるようにする */
const contents = ({ texts, images, removed }: NonNullable<Result["template"]>) => `
Excel テンプレートの文字（白い文字や小さい文字も含めて全部）:

${quote(texts.join("\n"), 20_000)}

Excel テンプレートの画像:

${images.length ? quote(images.join("\n")) : "ありません。"}

作り直したときに取り除いたもの:

${removed.length ? quote(removed.map((r) => `- ${r}`).join("\n")) : "ありません。"}
`;

export async function propose(event: any, checked: Checked | undefined, api: Api): Promise<void> {
  const repo = `/repos/${event.repository.full_name}`;
  const owner: string = event.repository.owner.login, main: string = event.repository.default_branch;
  const number: number = event.issue.number;
  if (!Number.isInteger(number)) throw new Error("投稿の番号が読めません");
  const branch = `submission/issue-${number}`;
  const comment = (body: string) => api("POST", `${repo}/issues/${number}/comments`, { body });
  const open: { number: number }[] = await api("GET", `${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`);
  const closeOpen = async () => { for (const p of open) await api("PATCH", `${repo}/pulls/${p.number}`, { state: "closed" }); };

  if (event.action === "closed") { // 投稿の取り下げか、掲載が済んだあと
    await closeOpen();
    await api("DELETE", `${repo}/git/refs/heads/${branch}`).catch((e) => { if (e.status !== 422 && e.status !== 404) throw e; });
    return;
  }

  const s = parseSubmission(String(event.issue.body ?? ""), String(event.issue.user.login));
  // zip のある投稿と、ない投稿を取り違えた結果は使わない
  if (checked?.result.ok && s && (s.zip === undefined) !== (checked.yaml === undefined)) checked = undefined;
  if (!checked?.result.ok || !checked.png || !s || !/^[a-z][a-z0-9-]{1,39}$/.test(s.id)) {
    await closeOpen(); // 前に作った依頼は、今の投稿と中身が違う
    if (!checked) {
      await comment("自動の検査が途中で止まりました。投稿のせいとは限りません。管理者が確かめるので、そのままお待ちください。");
      throw new Error("検査の結果がありません");
    }
    await comment(`テーマの投稿、ありがとうございます。載せる前に、次の所を直してください。\n\n${quote(checked.result.problems.map((p) => `- ${p.replaceAll("\n", "\n  ")}`).join("\n"))}\n\nこの投稿の「…」から「Edit」を選んで直すと、もう一度検査します。`);
    return;
  }

  const { result, png, template } = checked, yaml = checked.yaml ?? s.yaml, folder = `themes/${s.id}`;
  // 検査のあとで同じ名前のテーマが載っていたら、上書きしない
  const taken = await api("GET", `${repo}/contents/${folder}?ref=${main}`).then(() => true, (e) => { if (e.status !== 404) throw e; return false; });
  if (taken) throw new Error(`${folder} は、もう載っています`);
  const base = (await api("GET", `${repo}/git/ref/heads/${main}`)).object.sha;
  const blob = async (data: Buffer) => (await api("POST", `${repo}/git/blobs`, { content: data.toString("base64"), encoding: "base64" })).sha;
  const image = await blob(png!), book = template && await blob(template);
  const file = (name: string, what: object) => ({ path: `${folder}/${name}`, mode: "100644", type: "blob", ...what });
  const tree = (await api("POST", `${repo}/git/trees`, {
    base_tree: (await api("GET", `${repo}/git/commits/${base}`)).tree.sha,
    tree: [file("theme.yaml", { content: yaml }), file("meta.yaml", { content: metaYaml(s, result.pages) }), file("preview.png", { sha: image }), ...(book ? [file("template.xlsx", { sha: book })] : [])],
  })).sha;
  const title = `テーマを追加: ${s.id}`;
  const commit = (await api("POST", `${repo}/git/commits`, { message: `${title}\n\n投稿: #${number}`, tree, parents: [base] })).sha;
  await api("PATCH", `${repo}/git/refs/heads/${branch}`, { sha: commit, force: true })
    .catch((e) => { if (e.status !== 422 && e.status !== 404) throw e; return api("POST", `${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit }); });

  const body = `投稿 #${number} のテーマです。**承認するなら「Merge pull request」、載せないなら「Close pull request」を押してください。** Merge すると、数分でギャラリーとプレイグラウンドに出ます。

![サンプル](https://raw.githubusercontent.com/${event.repository.full_name}/${commit}/${folder}/preview.png)

投稿された内容:

${quote(`名前: ${s.name}\n説明: ${s.summary}\n向く文書: ${s.use}\n作者: ${s.author}\n印刷: 全 ${result.total} ページ${template ? "\nExcel テンプレート: 付いています" : ""}`)}

自動の検査では、書ける項目、大きさ、同じ名前がないこと、CC0 と権利の確認にチェックがあること、サンプルを変換できることを確かめました。${template ? "Excel テンプレートは、マクロ、外部への参照、埋め込んだファイルがないことを確かめ、使うものだけで新しく作り直しました。" : ""}

目で確かめる所:

- サンプルのスタイルが崩れていないか
- 会社の名前、個人情報、宣伝、ふさわしくない言葉がないか（YAML の # の行も）
- ほかの人のテーマの写しに見えないか${template ? "\n- お客様や会社の様式を元にしたように見えないか。下の「Excel テンプレートの文字」に、画面では見えにくい文字も全部あります" : ""}

標準から変えた言葉:

${result.texts.length ? quote(result.texts.join("\n")) : "ありません。"}
${template ? contents(result.template!) : ""}
Closes #${number}
`;
  let pull: number;
  try {
    pull = open[0]?.number ?? (await api("POST", `${repo}/pulls`, { title, head: branch, base: main, body })).number;
    if (open[0]) await api("PATCH", `${repo}/pulls/${pull}`, { title, body });
  } catch (e) {
    // Settings > Actions で、pull request を作ることが許されていないとき
    await comment("検査を通りました。掲載の依頼を作る所で止まったので、管理者が確かめます。そのままお待ちください。");
    throw e;
  }
  await comment(`検査を通り、掲載の依頼 #${pull} ができました。サンプル画像もそこで見られます。管理者が目で確かめて承認すると、ギャラリーとプレイグラウンドに出ます。\n\n直すときは、この投稿の「…」から「Edit」を選んでください。取りやめるときは、この投稿を閉じてください。`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH!, "utf8"));
  await propose(event, await readResult(process.argv[2]!), githubApi(process.env.GITHUB_TOKEN!, process.env.GITHUB_API_URL));
}
