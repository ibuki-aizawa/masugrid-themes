// サンプルの原稿を、投稿されたテーマに当てるときの決まり。投稿のページと、サンプルの画像づくりの両方で使う。

interface Column { label: string; field?: string }
interface Look { revisions: { columns: Column[] | null }; sections: Record<string, { columns?: Column[] | undefined }> }

/** サンプルの表の列と、テーマの field の対応。「改訂内容」などの見出しは、本体のサンプルと同じ文字にする */
const FIELDS: Record<string, string> = { version: "版", date: "日付", author: "担当", description: "改訂内容" };
const cells = (row: string) => row.split("|").slice(1, -1).map((s) => s.trim());

/** よく使う変数に入れる見本の文字。Masugrid Studio のサンプルと同じ */
const VALUES: Record<string, string> = {
  system: "備品貸出管理システム", subsystem: "貸出管理", subsystem_id: "A01", project: "備品管理の見直し", function: "貸出の申請", function_id: "F-01", transaction: "貸出申請", transaction_id: "T-01",
  updated: "2026-12-30", updater: "佐藤", approver: "鈴木", reviewer: "田中", company: "架空システム株式会社", department: "開発部",
};

/** サンプルの原稿を、テーマに合わせる。テーマが使う変数で、サンプルにないものには見本の文字を入れる。texts は Excel テンプレートの文字 */
export function fitSample(sample: string, theme: Look, texts: string[] = []): string {
  const [front] = /^---\n[^]*?\n---\n/.exec(sample) ?? [""], names = new Set<string>(), auto = ["page", "pages", "sheet", "body", "toc"];
  for (const [, name] of (JSON.stringify(theme) + texts.join("\n")).matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)) if (!auto.includes(name!) && !new RegExp(`^\\s*${name!.replaceAll(".", "\\.")}:`, "m").test(front)) names.add(name!);
  const lines = [...names].map((n) => `  ${JSON.stringify(n)}: ${JSON.stringify(VALUES[n] ?? n)}\n`).join("");
  return fillRevisions(lines ? sample.replace(/^variables:\n/m, (v) => v + lines) : sample, theme);
}

/** 改訂履歴の列を変えたテーマでも見た目がわかるように、サンプルの表をその列に合わせる。サンプルにない項目は空のまま見せる。列を変えていないテーマでは、何も変わらない */
export function fillRevisions(sample: string, theme: Look): string {
  const columns = theme.sections.revisions?.columns ?? theme.revisions.columns;
  if (!columns) return sample;
  return sample.replace(/(?<=<section class="revisions">\n\n)[^]*?(?=\n\n<\/section>)/, (table) => {
    const [head, , ...rows] = table.split("\n").map(cells);
    const value = (c: Column, row: string[], n: number) => {
      const at = head!.indexOf(FIELDS[c.field ?? ""] ?? c.label);
      return at >= 0 ? row[at]! : ({ no: String(n + 1), kind: n ? "変更" : "新規", place: "全体" } as Record<string, string>)[c.field ?? ""] ?? "";
    };
    const label = (c: Column) => c.label.trim().replaceAll("|", "\\|").replaceAll("\n", "<br>");
    return [columns.map(label), columns.map(() => "---"), ...rows.map((r, n) => columns.map((c) => value(c, r, n)))].map((r) => `| ${r.join(" | ")} |`).join("\n");
  });
}
