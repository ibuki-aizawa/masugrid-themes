// テーマが、ギャラリーの決まりに合うかを確かめる。公開前の検査と、投稿のページの両方で使う。
// Node.js にもブラウザーにもある機能だけで書く。
export type Meta = { name: string; summary: string; use: string; author: string; pages: number[] };

type Engine = {
  resolveTheme: (source: unknown, load: (path: string) => Promise<Uint8Array>) => Promise<any>;
  builtinThemes: Record<string, unknown>;
  parseYaml: (text: string, options?: object) => unknown;
};

export const MAX_BYTES = 20_000;
export const LIMITS = { name: 20, summary: 60, use: 40, author: 40 } as const;
const MERMAID_THEMES = ["default", "neutral", "dark", "forest", "base"];
// 色、数、フォントの名前だけ。url() や、文字列を閉じて別の指定を足す書き方は通さない
const PLAIN = /^(#[0-9a-f]{3,8}|-?\d+(\.\d+)?(px|pt|em|%)?|[\p{L}\p{N} ,._-]{1,80})$/iu;
export const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
// タブと改行のほかの、目に見えない文字。向きを変える文字などで、確かめる人の目をごまかせないようにする
const HIDDEN_IN_YAML = /(?![\t\n\r])[\p{Cc}\p{Cf}\u2028\u2029]/u;

/** フォルダーと URL に使う名前。使えなければ、その理由 */
export const idProblem = (id: string): string | undefined =>
  /^[a-z][a-z0-9-]{1,39}$/.test(id) ? undefined : "英小文字で始め、英小文字、数字、- だけの2から40文字にしてください";

/** 一覧に出す1行の文字。使えなければ、その理由 */
export function textProblem(key: keyof typeof LIMITS, v: unknown): string | undefined {
  return typeof v !== "string" || !v.trim() || v.length > LIMITS[key] || HIDDEN.test(v) ? `1行で ${LIMITS[key]} 文字までの文字にしてください` : undefined;
}

export function createYamlCheck({ resolveTheme, builtinThemes, parseYaml }: Engine) {
  /** theme.yaml を確かめ、Masugrid が使う形にして返す。決まりに合わなければ、直す所を示して止まる。template は、Excel テンプレートが添えられているか */
  return async (yaml: string, template = false): Promise<any> => {
    const fail = (m: string): never => { throw new Error(m); };
    const data = new TextEncoder().encode(yaml);
    if (data.length > MAX_BYTES) fail(`theme.yaml は ${MAX_BYTES / 1000} KB までです`);
    if (HIDDEN_IN_YAML.test(yaml.replace(/^\ufeff/, ""))) fail("theme.yaml に、目に見えない特殊な文字が入っています。消してください");
    let own: any;
    try { own = parseYaml(yaml, { schema: "failsafe" }); }
    catch (e) { fail(`theme.yaml を YAML として読めません。\n${(e as Error).message}`); }
    if (typeof own !== "object" || !own || Array.isArray(own)) fail("theme.yaml に設定がありません");
    if (own.extends !== undefined && !(typeof own.extends === "string" && Object.hasOwn(builtinThemes, own.extends))) fail(`extends に書けるのは ${Object.keys(builtinThemes).join("、")} だけです`);
    const points = own.excelTemplate !== undefined && own.excelTemplate !== "null";
    if (template ? own.excelTemplate !== "template.xlsx" : points) fail(template ? "Excel テンプレートを付けるテーマには、excelTemplate: template.xlsx と書いてください" : "excelTemplate を使うテーマは、theme.yaml と template.xlsx を zip にして投稿してください");
    const theme = await resolveTheme("theme.yaml", async () => data)
      .catch((e: Error) => fail(e.message.replace(/(?:\(全体\): )?Unrecognized keys?: /g, "使えない項目があります: ")));
    if (!MERMAID_THEMES.includes(theme.mermaid.theme)) fail(`mermaid.theme は ${MERMAID_THEMES.join("、")} のどれかにしてください`);
    for (const [k, v] of Object.entries(theme.mermaid.variables)) if (!/^\w+$/.test(k) || !PLAIN.test(v as string)) fail(`mermaid.variables の ${k} に書けるのは、色、数、フォントの名前だけです`);
    if (own.name === undefined) fail("theme.yaml に name(テーマの名前)を書いてください");
    const name = textProblem("name", theme.name);
    if (name) fail(`theme.yaml の name は、${name}`);
    return theme;
  };
}
