// 投稿フォーム(.github/ISSUE_TEMPLATE/theme.yml)の約束。投稿のページと、自動の検査が同じものを使う。
// 書き込みの権限を持つ自動処理からも読むので、ほかのライブラリは使わない。
export const REPOSITORY = "ibuki-aizawa/masugrid-themes";

/** フォームの欄。id はページから欄を埋めるのに、label は送られた文章から読むのに使う */
export const FIELDS = [
  { id: "theme_id", label: "英数字の名前" },
  { id: "theme_name", label: "テーマの名前" },
  { id: "summary", label: "説明" },
  { id: "use", label: "向く文書" },
  { id: "yaml", label: "テーマの YAML" },
] as const;
export const CONSENT = "確認";
export const CONSENTS = 3;

export type Submission = { id: string; name: string; summary: string; use: string; yaml: string; author: string; agreed: boolean };

/** GitHub が作った投稿の文章から、欄の中身を取り出す。形が違えば undefined */
export function parseSubmission(body: string, login: string): Submission | undefined {
  let rest = `\n${body.replace(/\r\n?/g, "\n")}`;
  const values: string[] = [];
  const labels = [...FIELDS.map((f) => f.label), CONSENT];
  for (const [i, label] of labels.entries()) {
    const mark = `\n### ${label}\n`;
    // YAML の中に同じ見出しが書かれていても、本物の「確認」は最後にある
    const at = i === labels.length - 1 ? rest.lastIndexOf(mark) : rest.indexOf(mark);
    if (at < 0) return undefined;
    values.push(rest.slice(0, at));
    rest = rest.slice(at + mark.length - 1);
  }
  const [, id, name, summary, use, fenced] = values.map((v) => (v.trim() === "_No response_" ? "" : v.trim())) as [string, string, string, string, string, string];
  const yaml = /^(`{3,})ya?ml\n([\s\S]*?)\n?\1$/.exec(fenced)?.[2] ?? fenced;
  if (!/^[\w-]{1,39}$/.test(login)) return undefined;
  return { id, name, summary, use, yaml: `${yaml.replace(/^\ufeff/, "").trimEnd()}\n`, author: `@${login}`, agreed: (rest.match(/^- \[[xX]\] /gm) ?? []).length === CONSENTS };
}

/** 投稿から meta.yaml を作る。値は JSON の文字列にして、YAML の書き方として読まれないようにする */
export const metaYaml = (s: Submission, pages: readonly number[]): string =>
  `name: ${JSON.stringify(s.name)}\nsummary: ${JSON.stringify(s.summary)}\nuse: ${JSON.stringify(s.use)}\nauthor: ${JSON.stringify(s.author)}\npages: [${pages.join(", ")}]\n`;

/** 欄を埋めて投稿フォームを開く住所 */
export function formUrl(values: Record<(typeof FIELDS)[number]["id"], string>): string {
  const url = new URL(`https://github.com/${REPOSITORY}/issues/new`);
  url.searchParams.set("template", "theme.yml");
  url.searchParams.set("title", `テーマの投稿: ${values.theme_name}`);
  for (const { id } of FIELDS) if (values[id]) url.searchParams.set(id, values[id]);
  return url.href;
}

/** 他人の書いた文字を、GitHub の文章に安全に入れる。囲みの中なら、リンクや @ の呼び出しにならない */
export function quote(text: string, max = 3000): string {
  const t = text.length > max ? `${text.slice(0, max)}\n(長いので省きました)` : text;
  const longest = Math.max(2, ...(t.match(/`+/g) ?? []).map((m) => m.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${t}\n${fence}`;
}
