// 検査の結果を投稿者に知らせ、通っていれば、掲載の依頼(pull request)を作る。
// 書き込みの権限を持つので、ライブラリは入れず、投稿の中身は文字として運ぶだけにする。
// 使い方: node scripts/propose.ts <check-submission.ts の結果のフォルダー>
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { metaYaml, parseSubmission, quote } from "../src/submission.ts";
import type { Result } from "./check-submission.ts";

const MAX_PNG = 5_000_000;
const PNG = Buffer.from("89504e470d0a1a0a", "hex");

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
export async function readResult(dir: string): Promise<{ result: Result; png?: Buffer } | undefined> {
  try {
    const r = JSON.parse(await readFile(join(dir, "result.json"), "utf8"));
    const texts = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");
    if (typeof r.ok !== "boolean" || !texts(r.problems) || !texts(r.texts)) return undefined;
    if (!r.ok) return { result: r };
    if (!Number.isInteger(r.total) || !Array.isArray(r.pages) || r.pages.length !== 2 || !r.pages.every((p: unknown) => Number.isInteger(p) && (p as number) > 0)) return undefined;
    const png = await readFile(join(dir, "preview.png"));
    return png.length <= MAX_PNG && png.subarray(0, 8).equals(PNG) ? { result: r, png } : undefined;
  } catch { return undefined; }
}

export async function propose(event: any, checked: Awaited<ReturnType<typeof readResult>>, api: Api): Promise<void> {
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
  if (!checked?.result.ok || !checked.png || !s || !/^[a-z][a-z0-9-]{1,39}$/.test(s.id)) {
    await closeOpen(); // 前に作った依頼は、今の投稿と中身が違う
    if (!checked) {
      await comment("自動の検査が途中で止まりました。投稿のせいとは限りません。管理者が確かめるので、そのままお待ちください。");
      throw new Error("検査の結果がありません");
    }
    await comment(`テーマの投稿、ありがとうございます。載せる前に、次の所を直してください。\n\n${quote(checked.result.problems.map((p) => `- ${p.replaceAll("\n", "\n  ")}`).join("\n"))}\n\nこの投稿の「…」から「Edit」を選んで直すと、もう一度検査します。`);
    return;
  }

  const { result, png } = checked, folder = `themes/${s.id}`;
  // 検査のあとで同じ名前のテーマが載っていたら、上書きしない
  const taken = await api("GET", `${repo}/contents/${folder}?ref=${main}`).then(() => true, (e) => { if (e.status !== 404) throw e; return false; });
  if (taken) throw new Error(`${folder} は、もう載っています`);
  const base = (await api("GET", `${repo}/git/ref/heads/${main}`)).object.sha;
  const image = (await api("POST", `${repo}/git/blobs`, { content: png!.toString("base64"), encoding: "base64" })).sha;
  const file = (name: string, what: object) => ({ path: `${folder}/${name}`, mode: "100644", type: "blob", ...what });
  const tree = (await api("POST", `${repo}/git/trees`, {
    base_tree: (await api("GET", `${repo}/git/commits/${base}`)).tree.sha,
    tree: [file("theme.yaml", { content: s.yaml }), file("meta.yaml", { content: metaYaml(s, result.pages) }), file("preview.png", { sha: image })],
  })).sha;
  const title = `テーマを追加: ${s.id}`;
  const commit = (await api("POST", `${repo}/git/commits`, { message: `${title}\n\n投稿: #${number}`, tree, parents: [base] })).sha;
  await api("PATCH", `${repo}/git/refs/heads/${branch}`, { sha: commit, force: true })
    .catch((e) => { if (e.status !== 422 && e.status !== 404) throw e; return api("POST", `${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit }); });

  const body = `投稿 #${number} のテーマです。**承認するなら「Merge pull request」、載せないなら「Close pull request」を押してください。** Merge すると、数分でギャラリーとプレイグラウンドに出ます。

![サンプル](https://raw.githubusercontent.com/${event.repository.full_name}/${commit}/${folder}/preview.png)

投稿された内容:

${quote(`名前: ${s.name}\n説明: ${s.summary}\n向く文書: ${s.use}\n作者: ${s.author}\n印刷: 全 ${result.total} ページ`)}

自動の検査では、書ける項目、大きさ、同じ名前がないこと、CC0 と権利の確認にチェックがあること、サンプルを変換できることを確かめました。

目で確かめる所:

- サンプルのスタイルが崩れていないか
- 会社の名前、個人情報、宣伝、ふさわしくない言葉がないか（YAML の # の行も）
- ほかの人のテーマの写しに見えないか

標準から変えた言葉:

${result.texts.length ? quote(result.texts.join("\n")) : "ありません。"}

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
