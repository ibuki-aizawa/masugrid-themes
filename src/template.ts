// 投稿された Excel テンプレートを確かめ、安全な xlsx に作り直す。公開前の検査と、投稿のページの両方で使う。
// 元のファイルは公開しない。Masugrid が使うもの(文字、書式、結合、画像、印刷の設定)だけを読み、新しいブックに書き直すので、
// マクロ、数式、リンク、作成者の名前などは、知らない形で入っていても残らない。
// 下の一覧で断るのは、残らないことを投稿した人に伝えないと、思った動きにならないものと、危ないと分かっているもの。
// Node.js にもブラウザーにもある機能だけで書く。
import { HIDDEN } from "./check.ts";
import { cleanImage } from "./image.ts";

type Edge = { line: string; color: string };
type Style = { font?: any; fill?: string; border?: Record<string, Edge | undefined>; h?: string; v?: string; wrap?: boolean; rotation?: number; indent?: number };
type Cell = { value?: string | ({ text: string } & Record<string, any>)[]; style: Style };
type Picture = { row: number; col: number; offsetX: number; offsetY?: number; width: number; height: number; data: Uint8Array; ext: string; alt: string };
type Sheet = {
  name: string; cells: Map<string, Cell>; merges: { row: number; col: number; rows: number; cols: number }[]; pictures: Picture[];
  colPx: number[]; rowPx: number[]; orientation: string; paper: number; margins?: Record<string, number>; header?: string; footer?: string; gridlines: boolean;
};
type Zip = Record<string, Uint8Array>;
type Engine = {
  readTemplate: (data: Uint8Array, warn: (m: string) => void) => { sheets: any[] };
  writeXlsx: (sheets: any[], book: any) => Uint8Array;
  unzipSync: (data: Uint8Array, options?: { filter?: (file: { name: string; size: number; originalSize: number }) => boolean }) => Zip;
};

export const TEMPLATE = "template.xlsx";
export const TEMPLATE_LIMITS = { zip: 2_000_000, unpacked: 20_000_000, files: 300, sheets: 10, columns: 200, rows: 300, images: 10, letters: 5000 } as const;
const L = TEMPLATE_LIMITS, MB = 1_000_000;

export type Cleaned = {
  /** 作り直した xlsx */
  data: Uint8Array;
  /** 公開される文字の全部。白い文字や小さい文字も、ここに出る */
  texts: string[];
  /** 入っている画像 */
  images: string[];
  /** 取り除いたもの */
  removed: string[];
  /** 本文のシートの列の数と向き。一覧に出す */
  columns: number; landscape: boolean;
};

const text = (data: Uint8Array | undefined) => new TextDecoder().decode(data);
const plain = (v: Cell["value"]) => (typeof v === "string" ? v : (v ?? []).map((r) => r.text).join(""));
const unescape = (s: string) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, k: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[k]!);

/** zip を広げる。広げたあとの大きさを先に確かめるので、小さく見せかけた大きなファイルで止まらない */
export function unpack(data: Uint8Array, unzipSync: Engine["unzipSync"], want: (name: string) => boolean = () => true): Zip {
  let files = 0, size = 0, wrong = "";
  const seen = new Set<string>();
  const zip = unzipSync(data, {
    filter: (f) => {
      files++; size += f.originalSize;
      if (files > L.files || size > L.unpacked) wrong = `中身が大きすぎます。広げた大きさで ${L.unpacked / MB} MB まで、ファイルは ${L.files} 個までにしてください`;
      if (seen.has(f.name)) wrong = "同じ名前のファイルが2つ入っていて、読み取れません";
      seen.add(f.name);
      return !wrong && want(f.name);
    },
  });
  if (wrong) throw new Error(wrong);
  return zip;
}

/** 投稿の zip から、theme.yaml と template.xlsx を取り出す。Studio のエクスポートと同じで、フォルダーに入っていてもよい */
export function readPackage(data: Uint8Array, unzipSync: Engine["unzipSync"]): { yaml: string; template?: Uint8Array } {
  if (data.length > L.zip) throw new Error(`zip は ${L.zip / MB} MB までです`);
  let zip: Zip;
  const own = new RegExp(`^(?!__MACOSX/)(?:[^/]+/)?(?:theme\\.yaml|${TEMPLATE.replace(".", "\\.")})$`);
  try { zip = unpack(data, unzipSync, (n) => own.test(n)); }
  catch (e) { throw /[ぁ-ん]/.test((e as Error).message) ? e : new Error("zip を読み取れません。パスワードのない zip にしてください"); }
  const main = Object.keys(zip).filter((n) => n.endsWith("theme.yaml"));
  if (main.length !== 1) throw new Error(main.length ? "theme.yaml が2つ以上入っています。1つにしてください" : "zip に theme.yaml が入っていません。Masugrid Studio の「テーマをエクスポート（zip）」の形にしてください");
  let yaml: string;
  try { yaml = new TextDecoder("utf-8", { fatal: true }).decode(zip[main[0]!]); } catch { throw new Error("theme.yaml を読めません。UTF-8 で保存し直してください"); }
  return { yaml, template: zip[main[0]!.slice(0, -"theme.yaml".length) + TEMPLATE] };
}

// ---- 受け付けないもの。部品の名前、部品どうしのつながり、数式の3つから見つける

const PARTS: [RegExp, string][] = [
  [/vbaProject|\/vba/i, "マクロ(VBA)が入っています。マクロのない .xlsx で保存し直してください"],
  [/\/(macrosheets|dialogsheets|intlmacrosheets)\//i, "Excel 4.0 のマクロのシートが入っています。シートを消してください"],
  [/\/(activeX|ctrlProps|embeddings)\//i, "ボタンなどのコントロールか、埋め込んだファイルが入っています。消してください"],
  [/\/externalLinks\//i, "ほかのブックへの参照が入っています。「データ」の「リンクの編集」で解除してください"],
  [/\/(connections\.xml$|queryTables\/|model\/)/i, "外部のデータへの接続が入っています。「データ」の「クエリと接続」で消してください"],
  [/\/(webextensions|customUI)\/|^customUI/i, "アドインの設定が入っています。消してください"],
];
const TYPES: [RegExp, string][] = [[/macroEnabled|vbaProject/i, PARTS[0]![1]], [/macrosheet|dialogsheet/i, PARTS[1]![1]], [/activeX|oleObject|controlproperties/i, PARTS[2]![1]], [/externalLink/i, PARTS[3]![1]], [/\.connections\+xml|queryTable/i, PARTS[4]![1]], [/webextension/i, PARTS[5]![1]]];
/** ほかのブック([1]Sheet1!A1)、DDE(cmd|'…'!A1)、外と通信する関数 */
const FORMULA = /\[[^\]]*\]|\|'|\b(WEBSERVICE|FILTERXML|RTD|CALL|REGISTER(\.ID)?|EXEC|DDE|DDEAUTO|IMAGE|STOCKHISTORY|CUBE\w+)\s*\(/i;
const AUTO = /^(_xlnm\.)?auto_(open|close|activate|deactivate)/i;

function dangers(zip: Zip): string[] {
  const out = new Set<string>();
  const names = Object.keys(zip);
  for (const n of names) for (const [p, m] of PARTS) if (p.test(n)) out.add(m);
  const types = text(zip["[Content_Types].xml"]);
  for (const [p, m] of TYPES) if (p.test(types)) out.add(m);
  for (const n of names) {
    if (/\.rels$/i.test(n)) for (const [r] of text(zip[n]).matchAll(/<(?:\w+:)?Relationship\s[^>]*>/g)) {
      const type = /\bType\s*=\s*["']([^"']*)/.exec(r)?.[1]?.replace(/^.*\//, "") ?? "", outside = /\bTargetMode\s*=\s*["']External/i.test(r);
      if (outside && type === "image") out.add("ほかの場所にある画像を参照しています。画像をブックに埋め込んでください");
      else if (/^(oleObject|control|activeX\w*)$/i.test(type)) out.add(PARTS[2]![1]);
      else if (outside && type !== "hyperlink") out.add(PARTS[3]![1]);
      else if (/^(xlMacrosheet|xlIntlMacrosheet|dialogsheet)$/i.test(type)) out.add(PARTS[1]![1]);
      else if (/^(connections|queryTable)$/i.test(type)) out.add(PARTS[4]![1]);
    }
    if (/^customXml\//i.test(n) && text(zip[n]).includes("DataMashup")) out.add(PARTS[4]![1]);
    // 文字列の中の「[」は参照ではない
    if (/^xl\/worksheets\/[^/]+\.xml$/i.test(n)) for (const [, f] of text(zip[n]).matchAll(/<(?:\w+:)?f(?:\s[^>]*)?>([^<]*)</g)) {
      if (FORMULA.test(unescape(f!).replace(/"[^"]*"/g, '""'))) out.add("ほかのブックや外部のデータを読む数式が入っています。値に変えてください");
    }
  }
  for (const [d] of text(zip["xl/workbook.xml"]).matchAll(/<(?:\w+:)?definedName\s[^>]*>/g)) if (AUTO.test(/\bname\s*=\s*["']([^"']*)/.exec(d)?.[1] ?? "")) out.add(PARTS[1]![1]);
  return [...out];
}

/** セルの番地が Excel の範囲を超えるものは、読む前に断る。配列の大きさに使うため */
function checkRefs(zip: Zip): void {
  for (const [n, data] of Object.entries(zip)) {
    const xml = text(data);
    const bad = /^xl\/worksheets\/[^/]+\.xml$/i.test(n)
      ? [...xml.matchAll(/\s(?:r|ref)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].some((m) => !/^(?:[A-Z]{0,3}[1-9]\d{0,6}|[A-Z]{1,3})(?::(?:[A-Z]{0,3}[1-9]\d{0,6}|[A-Z]{1,3}))?$/.test(m[1] ?? m[2]!))
      : n === "xl/workbook.xml" && [...xml.matchAll(/<(?:\w+:)?definedName\s[^>]*>([^<]*)</g)].some((m) => /\d{8}|&#/.test(m[1]!));
    if (bad) throw new Error("セルの番地が正しくない所があり、読み取れません。Excel で開いて保存し直してください");
  }
}

// ---- 取り除いたものの一覧

function strips(zip: Zip): string[] {
  const names = Object.keys(zip), has = (p: RegExp) => names.some((n) => p.test(n)), any = (n: RegExp, x: RegExp) => names.some((k) => n.test(k) && x.test(text(zip[k])));
  const sheets = /^xl\/worksheets\/[^/]+\.xml$/i, out: string[] = [];
  const filled = (part: string, tags: string) => new RegExp(`<(?:\\w+:)?(?:${tags})(?:\\s[^>]*)?>\\s*[^<\\s]`).test(text(zip[part]));
  if (filled("docProps/core.xml", "creator|lastModifiedBy|title|subject|description|keywords|category") || filled("docProps/app.xml", "Company|Manager") || has(/^docProps\/custom\.xml$/i)) out.push("作成者、会社名などのプロパティ");
  if (any(/^xl\/workbook\.xml$/, /absPath/)) out.push("保存していたフォルダーの場所");
  if (has(/printerSettings/i)) out.push("プリンターの情報");
  if (has(/comments|\/persons\//i)) out.push("コメント");
  if (has(/^xl\/(revisions|revisionHeaders)/i)) out.push("変更の履歴");
  if (any(sheets, /<(?:\w+:)?hyperlink\s/)) out.push("リンク（文字は残ります）");
  if (any(sheets, /<(?:\w+:)?f[\s>]/)) out.push("数式（計算の結果の文字は残ります）");
  if (any(sheets, /<(?:\w+:)?dataValidation\s/)) out.push("入力規則");
  if (any(sheets, /<(?:\w+:)?conditionalFormatting[\s>]/)) out.push("条件付き書式");
  if ([...text(zip["xl/workbook.xml"]).matchAll(/<(?:\w+:)?definedName\s[^>]*>/g)].some(([d]) => !/\bname\s*=\s*["']_xlnm\./.test(d))) out.push("名前の定義");
  if (has(/^customXml\//i)) out.push("追加の XML データ");
  if (any(/^xl\/workbook\.xml$/, /<(?:\w+:)?(?:workbookProtection|fileSharing)\s+\w/) || any(sheets, /<(?:\w+:)?sheetProtection\s+\w/)) out.push("シートとブックの保護");
  return out;
}

// ---- 書式。Excel の決まりにある値だけを残し、知らない値は決まった値に置き換える

const LINES = new Set(["thin", "medium", "thick", "hair", "dotted", "double", "dashed", "mediumDashed", "dashDot", "mediumDashDot", "dashDotDot", "mediumDashDotDot", "slantDashDot"]);
const H = new Set(["general", "left", "center", "right", "fill", "justify", "centerContinuous", "distributed"]), V = new Set(["top", "center", "bottom", "justify", "distributed"]);
const color = (v: unknown) => (typeof v === "string" && /^[0-9A-F]{6}$/i.test(v) ? v.toUpperCase() : undefined);
const between = (v: unknown, min: number, max: number, or: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or);
const font = (f: any) => ({
  ...(typeof f.name === "string" && /^[\p{L}\p{N} ._-]{1,31}$/u.test(f.name) ? { name: f.name } : {}), ...(f.size === undefined ? {} : { size: between(f.size, 1, 409, 11) }),
  ...Object.fromEntries(["bold", "italic", "strike", "underline"].filter((k) => f[k]).map((k) => [k, true])), ...(f.color === undefined ? {} : { color: color(f.color) ?? "000000" }),
});
function style(s: Style): Style {
  const edge = (e: Edge | undefined) => e && { line: LINES.has(e.line) ? e.line : "thin", color: color(e.color) ?? "000000" };
  return {
    font: s.font && font(s.font), fill: color(s.fill), h: H.has(s.h!) ? s.h : "general", v: V.has(s.v!) ? s.v : "bottom", wrap: s.wrap === true,
    border: s.border && { left: edge(s.border.left), right: edge(s.border.right), top: edge(s.border.top), bottom: edge(s.border.bottom) },
    rotation: Number.isInteger(s.rotation) && ((s.rotation! > 0 && s.rotation! <= 180) || s.rotation === 255) ? s.rotation : undefined,
    indent: Number.isInteger(s.indent) && s.indent! > 0 ? Math.min(s.indent!, 250) : undefined,
  };
}

/** 目に見えない文字。改行だけは残す */
const visible = (s: string) => s.replace(/\r\n?/g, "\n").replace(new RegExp(`(?!\\n)${HIDDEN.source}`, "gu"), "");

export function createTemplateCheck({ readTemplate, writeXlsx, unzipSync }: Engine) {
  /** テンプレートを確かめ、作り直して返す。受け付けないものがあれば、直す所を全部示して止まる。theme は resolveTheme の結果 */
  return (data: Uint8Array, theme: any): Cleaned => {
    if (data.length > L.zip) throw new Error(`Excel テンプレートは ${L.zip / MB} MB までです`);
    if (data[0] === 0xd0 && data[1] === 0xcf) throw new Error("パスワードの付いたブックか、古い形式（.xls）のブックです。パスワードを外して、.xlsx で保存し直してください");
    let zip: Zip;
    try { zip = unpack(data, unzipSync); }
    catch (e) { throw /[ぁ-ん]/.test((e as Error).message) ? e : new Error("Excel のファイルとして読み取れません。.xlsx で保存し直してください"); }
    if (!zip["xl/workbook.xml"]) throw new Error("Excel のファイルとして読み取れません。.xlsx で保存し直してください");

    const found = dangers(zip);
    if (found.length) throw new Error(found.join("\n"));
    checkRefs(zip);
    const removed = strips(zip);

    const tags = [...text(zip["xl/workbook.xml"]).matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)].map(([t]) => t);
    if (tags.length > L.sheets) throw new Error(`シートは ${L.sheets} 枚までにしてください（いま ${tags.length} 枚）`);
    const hidden = new Set(tags.filter((t) => /\sstate\s*=\s*["'](?!visible)/.test(t)).map((t) => unescape(/\sname\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(t)?.slice(1).find((v) => v !== undefined) ?? "")));
    const warnings: string[] = [];
    // 画像は、大きさを読む前に中身を確かめる
    const pictures = Object.entries(zip).filter(([n]) => /^xl\/media\/[^/]+\.(png|jpe?g)$/i.test(n)).map(([n, d]) => [n.replace("xl/media/", ""), cleanImage(d)] as const).filter(([, r]) => typeof r === "string");
    if (pictures.length) throw new Error(pictures.map(([n, r]) => `画像 ${n}: ${r}`).join("\n"));
    let all: Sheet[];
    try { all = readTemplate(data, (m) => { warnings.push(m); }).sheets; }
    catch { throw new Error("Excel の中身が壊れていて、読み取れません。Excel で開いて保存し直してください"); }
    if (new Set(all.map((s) => s.name)).size < all.length) throw new Error("同じ名前のシートがあり、読み取れません");

    // 使うのは、表紙、セクションが名前で指す枠、残りの最初の枠だけ。選び方は Masugrid の render.ts と同じ
    const marker = (s: Sheet) => { for (const [k, c] of s.cells) if (plain(c.value).trim() === "{{body}}") return k.split(",").map(Number) as [number, number]; return undefined; };
    const frames = new Set(Object.values<any>(theme.sections ?? {}).map((x) => x.frame));
    const shown = all.filter((s) => !hidden.has(s.name));
    const first = shown.find((s) => s.name !== theme.labels.cover && marker(s) && !frames.has(s.name));
    const used = shown.filter((s) => s.name === theme.labels.cover || s === first || (frames.has(s.name) && marker(s)));
    for (const s of all) if (!used.includes(s)) removed.push(`使わないシート「${s.name}」`);
    if (!used.length) throw new Error(`「${theme.labels.cover}」という名前のシートも、{{body}} と書いたセルのあるシートもありません${hidden.size ? "。非表示のシートは使えないので、表示してください" : ""}`);

    const problems: string[] = [], texts: string[] = [], images: string[] = [];
    // 写せない図形などは、表紙や枠から抜け落ちるので、知らせて直してもらう。条件付き書式と入力規則は、取り除いたものに挙げている
    for (const m of warnings) if (used.some((s) => m.includes(`「${s.name}」`)) && !/条件付き書式/.test(m)) problems.push(m.replaceAll("雛形", "テンプレート"));
    let below = false, unseen = false, slimmed = false;
    const clear = (v: string) => { const c = visible(v); if (c !== v.replace(/\r\n?/g, "\n")) unseen = true; return c; };

    const sheets = used.map((s) => {
      const say = (what: string, t: string) => { if (t.trim()) texts.push(`${s.name} ${what}: ${t}`); };
      const at = s.name === theme.labels.cover ? undefined : marker(s), rows = s.rowPx.length, cols = s.colPx.length;
      if (cols > L.columns || rows > L.rows) { problems.push(`シート「${s.name}」が大きすぎます。横 ${L.columns} 列、縦 ${L.rows} 行までにしてください（いま ${cols} 列 × ${rows} 行）`); return undefined; }
      texts.push(`シートの名前: ${s.name}`);
      const cells = new Map<string, Cell>();
      for (const [k, c] of s.cells) {
        const [r, col] = k.split(",").map(Number) as [number, number];
        if (!(r < rows && col < cols)) continue; // 中身のないセルだけが外にある
        let value = typeof c.value === "string" ? clear(c.value) : c.value?.map(({ text: t, ...f }) => ({ ...font(f), text: clear(t) }));
        // {{body}} より下は、どの文書にも出ない。見えないものを公開しない
        if (at && r >= at[0] && !(r === at[0] && col === at[1]) && plain(value).trim()) { below = true; value = undefined; }
        cells.set(k, { value, style: style(c.style) });
        say(`${letters(col)}${r + 1}`, plain(value));
      }
      const taken = new Set<number>();
      for (const m of s.merges) for (let r = m.row; r < m.row + m.rows; r++) for (let c = m.col; c < m.col + m.cols; c++) {
        if (taken.has(r * L.columns + c)) throw new Error(`シート「${s.name}」のセルの結合が重なっていて、読み取れません。Excel で開いて保存し直してください`);
        taken.add(r * L.columns + c);
      }
      const pictures = s.pictures.flatMap((p) => {
        if (at && p.row >= at[0]) { below = true; return []; }
        const made = cleanImage(p.data);
        if (typeof made === "string") { problems.push(`シート「${s.name}」の画像: ${made}`); return []; }
        if (made.data.length !== p.data.length) slimmed = true;
        const inside = Number.isInteger(p.row) && Number.isInteger(p.col) && p.row < rows && p.col < cols && p.row >= 0 && p.col >= 0;
        const width = Math.round(between(p.width, 1, 4000, 1)), height = Math.round(between(p.height, 1, 4000, 1)), alt = clear(p.alt);
        if (!inside) { problems.push(`シート「${s.name}」の画像が、セルに文字や書式のある範囲の外にあります。範囲の中に置いてください`); return []; }
        images.push(`${s.name} ${letters(p.col)}${p.row + 1}: ${made.ext === "png" ? "PNG" : "JPEG"}、表示 ${width}×${height} px、元の大きさ ${made.width}×${made.height} px、${Math.ceil(made.data.length / 1000)} KB`);
        say("画像の説明", alt);
        return [{ row: p.row, col: p.col, offsetX: between(p.offsetX, 0, 4000, 0), offsetY: between(p.offsetY, 0, 4000, 0), width, height, data: made.data, ext: made.ext, alt }];
      });
      const bar = (v: string | undefined, what: string) => { const c = v && clear(v).replace(/&G/g, "").replace(/&"([^"]*)"/g, (m, f: string) => (BAR_FONT.test(f) ? m : "")); if (c) say(what, readable(c)); return c || undefined; };
      const size = (v: number) => between(v, 0, 2000, 20), margin = (k: string) => between(s.margins?.[k], 0, 10, 0.5);
      return {
        name: s.name, rowCount: rows, cells, merges: s.merges, pictures, links: [], breaks: [], firstPage: 1, header: bar(s.header, "ヘッダー"), footer: bar(s.footer, "フッター"),
        layout: {
          columns: cols, cellW: 20, cellH: 20, colPx: s.colPx.map(size), rowPx: s.rowPx.map(size), titleRows: 0, gridlines: s.gridlines === true,
          orientation: s.orientation === "landscape" ? "landscape" : "portrait", paper: Number.isInteger(s.paper) ? between(s.paper, 1, 118, 9) : 9,
          margins: { left: margin("left"), right: margin("right"), top: margin("top"), bottom: margin("bottom") },
        },
      };
    }).filter((s) => s !== undefined);

    if (sheets.some((s) => /[\\/?*[\]:\p{Cc}\p{Cf}]/u.test(s.name) || s.name.length > 31)) problems.push("シートの名前に、使えない文字が入っています");
    if (images.length > L.images) problems.push(`画像は ${L.images} 個までにしてください（いま ${images.length} 個）`);
    const length = texts.reduce((n, t) => n + t.length, 0);
    if (length > L.letters) problems.push(`文字が多すぎます。表紙と枠の文字は、合わせて ${L.letters.toLocaleString("en-US")} 文字までにしてください`);
    if (problems.length) throw new Error([...new Set(problems)].join("\n"));
    if (below) removed.push("{{body}} より下の文字と画像");
    if (unseen) removed.push("目に見えない特殊な文字");
    if (slimmed) removed.push("画像に付いていた撮影の情報など");

    const made = writeXlsx(sheets, { font: { name: theme.text.font, size: theme.text.size }, title: "", author: "" });
    if (made.length > L.zip) throw new Error(`Excel テンプレートは ${L.zip / MB} MB までです。画像を小さくしてください`);
    const main = sheets.find((s) => s.name === first?.name) ?? sheets[0]!;
    return { data: made, texts, images, removed, columns: main.layout.columns, landscape: main.layout.orientation === "landscape" };
  };
}

const BAR_FONT = /^[\p{L}\p{N} ._-]{1,31}(,[\p{L} ]{1,20})?$/u;
/** ヘッダーとフッターの書式の記号を、読める形にする */
const readable = (s: string) => s.replace(/&"[^"]*"|&K[0-9A-F]{6}|&\d+ ?/g, "").replace(/&([LCR])/g, (_, k: string) => ` ${{ L: "左", C: "中央", R: "右" }[k]}: `).trim();

function letters(col: number): string {
  let s = "";
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
