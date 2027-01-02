// サンプルの原稿を、投稿されたテーマに当てるときの決まり。投稿のページと、サンプルの画像づくりの両方で使う。

interface Column { label: string; field?: string }
interface Look { revisions: { columns: Column[] | null }; sections: Record<string, { columns?: Column[] | undefined }> }

/** サンプルの表の列と、テーマの field の対応。「改訂内容」などの見出しは、本体のサンプルと同じ文字にする */
const FIELDS: Record<string, string> = { version: "版", date: "日付", author: "担当", description: "改訂内容" };
const cells = (row: string) => row.split("|").slice(1, -1).map((s) => s.trim());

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
