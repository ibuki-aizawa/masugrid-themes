import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { cleanImage } from "../src/image.ts";
import { checkTemplate, readPackage, unpack, zipSync } from "../scripts/template.ts";
import { check, checkYaml } from "../scripts/themes.ts";
import { masugrid } from "../scripts/masugrid.ts";

const YAML = "name: 見本\nexcelTemplate: template.xlsx\n", META = "name: 見本\nsummary: 説明\nuse: 用途\nauthor: 作者\npages: [1, 2]\n";
const book = new Uint8Array(await readFile(join(masugrid, "examples/themes/customer.xlsx")));
const theme = await checkYaml(YAML, true);
const bytes = (s: string) => new TextEncoder().encode(s), str = (b: Uint8Array) => new TextDecoder().decode(b);
const WB = "xl/workbook.xml", RELS = "xl/_rels/workbook.xml.rels", S1 = "xl/worksheets/sheet1.xml", S1R = "xl/worksheets/_rels/sheet1.xml.rels";
const T = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

/** 見本のブックに細工をしたもの */
function crafted(edit: (p: { [k: string]: Uint8Array }, sub: (part: string, from: string | RegExp, to: string) => void) => void): Uint8Array {
  const p = unpack(book);
  edit(p, (part, from, to) => {
    const before = str(p[part]!), after = before.replace(from, () => to);
    assert.notEqual(after, before, `${part} に ${from} がない`);
    p[part] = bytes(after);
  });
  return zipSync(p);
}
const rel = (type: string, target: string, outside = false) => `<Relationship Id="x1" Type="${T}${type}" Target="${target}"${outside ? ' TargetMode="External"' : ""}/></Relationships>`;
const chunk = (type: string, data: Uint8Array) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]), n = Buffer.alloc(4), c = Buffer.alloc(4);
  n.writeUInt32BE(data.length); c.writeUInt32BE(crc32(body));
  return Buffer.concat([n, body, c]);
};
function png(w = 40, h = 40, extra: Uint8Array = new Uint8Array(), tail = ""): Uint8Array {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return new Uint8Array(Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), extra, chunk("IDAT", deflateSync(Buffer.alloc((40 * 3 + 1) * 40))), chunk("IEND", Buffer.alloc(0)), Buffer.from(tail)]));
}

test("受け付けない Excel は、理由を示して断る", () => {
  const bad: [string, Uint8Array, RegExp][] = [
    ["VBA", crafted((p) => { p["xl/vbaProject.bin"] = bytes("x"); }), /マクロ\(VBA\)/],
    ["拡張子だけ変えた .xlsm", crafted((_, sub) => sub("[Content_Types].xml", "spreadsheetml.sheet.main+xml", "sheet.macroEnabled.main+xml")), /マクロ\(VBA\)/],
    ["Excel 4.0 のマクロ", crafted((p) => { p["xl/macrosheets/sheet1.xml"] = bytes("<a/>"); }), /Excel 4\.0/],
    ["自動で動く名前", crafted((_, sub) => sub(WB, "</sheets>", '</sheets><definedNames><definedName name="_xlnm.Auto_Open">A!$A$1</definedName></definedNames>')), /Excel 4\.0/],
    ["ActiveX", crafted((p) => { p["xl/activeX/activeX1.xml"] = bytes("<a/>"); }), /コントロール/],
    ["埋め込みのファイル", crafted((p, sub) => { p["xl/x.bin"] = bytes("x"); sub(S1R, "</Relationships>", rel("oleObject", "../x.bin")); }), /埋め込んだファイル/],
    ["ほかのブック", crafted((_, sub) => sub(RELS, "</Relationships>", rel("externalLinkPath", "file:///x.xlsx", true))), /ほかのブックへの参照/],
    ["データの接続", crafted((p) => { p["xl/connections.xml"] = bytes("<a/>"); }), /外部のデータへの接続/],
    ["アドイン", crafted((p) => { p["xl/webextensions/webextension1.xml"] = bytes("<a/>"); }), /アドイン/],
    ["外と通信する数式", crafted((_, sub) => sub(S1, "</row>", '<c r="ZZ1" t="str"><f>webservice("http://example.com")</f><v>a</v></c></row>')), /外部のデータを読む数式/],
    ["DDE", crafted((_, sub) => sub(S1, "</row>", `<c r="ZZ1" t="str"><f>cmd|'/c calc'!A1</f><v>a</v></c></row>`)), /外部のデータを読む数式/],
    ["よその画像", crafted((p, sub) => { delete p["xl/media/image1.png"]; sub("xl/drawings/_rels/drawing1.xml.rels", /<Relationship\s[^>]*>\s*(<\/Relationships>)/, rel("image", "http://example.com/a.png", true)); }), /ほかの場所にある画像/],
    ["画像に見せかけたもの", crafted((p) => { p["xl/media/image1.png"] = bytes("<html><script>"); }), /画像/],
    ["大きすぎる画像", crafted((p) => { p["xl/media/image1.png"] = png(60_000, 60_000); }), /画像/],
    ["広げると大きいもの", crafted((p) => { p["xl/big.xml"] = new Uint8Array(21_000_000); }), /大きすぎます/],
    ["遠いセル", crafted((_, sub) => sub(S1, "</sheetData>", '<row r="1048576"><c r="XFD1048576" t="str"><v>a</v></c></row></sheetData>')), /大きすぎます/],
    ["おかしな番地", crafted((_, sub) => sub(S1, /<mergeCell ref="[^"]*"/, '<mergeCell ref="A1:ZZZZZ99999999"')), /番地/],
    ["パスワード付き", new Uint8Array(Buffer.from("d0cf11e0a1b11ae1", "hex")), /パスワード/],
    ["Excel でないもの", bytes("hello"), /読み取れません/],
    ["2 MB を超えるもの", new Uint8Array(2_000_001), /2 MB/],
    ["非表示のシートだけ", crafted((p) => { p[WB] = bytes(str(p[WB]!).replace(/<sheet /g, '<sheet state="hidden" ')); }), /非表示/],
  ];
  for (const [name, data, message] of bad) assert.throws(() => checkTemplate(data, theme), message, name);
});

test("受け付けた Excel は、使うものだけで作り直す", () => {
  const SECRET = "TORINOZOKU";
  const made = checkTemplate(crafted((p, sub) => {
    p["docProps/core.xml"] = bytes(`<cp:coreProperties xmlns:cp="a" xmlns:dc="b"><dc:creator>${SECRET}</dc:creator></cp:coreProperties>`);
    p["xl/printerSettings/printerSettings1.bin"] = bytes(SECRET);
    p["xl/comments1.xml"] = bytes(`<comments>${SECRET}</comments>`);
    p["customXml/item1.xml"] = bytes(`<a>${SECRET}</a>`);
    p["xl/media/image1.png"] = png(40, 40, chunk("tEXt", bytes(`Author\0${SECRET}`)), `PK${SECRET}`);
    p["xl/worksheets/sheet9.xml"] = bytes(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${SECRET}</t></is></c></row></sheetData></worksheet>`);
    sub(RELS, "</Relationships>", rel("worksheet", "worksheets/sheet9.xml").replace("x1", "x9"));
    sub(WB, "</sheets>", '<sheet name="控え" sheetId="99" state="veryHidden" r:id="x9"/></sheets>');
    sub("xl/styles.xml", /style="(thin|medium)"/, `style="thin&quot;/&gt;&lt;x a=&quot;${SECRET}"`);
  }), theme);
  for (const [name, data] of Object.entries(unpack(made.data))) assert.ok(!Buffer.from(data).includes(SECRET), name);
  assert.ok(!made.texts.join().includes(SECRET));
  for (const what of [/プロパティ/, /プリンター/, /コメント/, /XML/, /撮影の情報/, /控え/]) assert.ok(made.removed.some((r) => what.test(r)), String(what));
  assert.equal(made.images.length, 1);
  assert.ok(Object.keys(unpack(made.data)).every((n) => /\.(xml|rels|png)$/.test(n)));
});

test("作り直したものをもう一度確かめると、取り除くものはなく、文字も同じ", () => {
  const once = checkTemplate(book, theme), twice = checkTemplate(once.data, theme);
  assert.deepEqual(twice.removed, []);
  assert.deepEqual(twice.texts, once.texts);
  assert.deepEqual(twice.images, once.images);
  assert.ok(once.texts.some((t) => t.includes("{{body}}")));
});

test("載せるのは、作り直したものだけ", async () => {
  const { data, texts } = checkTemplate(book, theme);
  const t = await check("ok", YAML, META, data);
  assert.deepEqual(t.template!.texts, texts);
  assert.equal(t.template!.data, data);
  await assert.rejects(check("ng", YAML, META, book), /作り直してください/);
  await assert.rejects(check("ng", YAML, META), /zip/);
  await assert.rejects(check("ng", "name: 見本\n", META, data), /excelTemplate/);
  await assert.rejects(check("ng", "name: 見本\nexcelTemplate: ../a.xlsx\n", META, data), /excelTemplate/);
});

test("投稿の zip は、決まった名前のファイルだけを読む", () => {
  const y = bytes(YAML);
  assert.deepEqual(readPackage(zipSync({ "a/theme.yaml": y, "a/template.xlsx": book, "a/sample.md": y, "__MACOSX/theme.yaml": y })), { yaml: YAML, template: book });
  assert.deepEqual(readPackage(zipSync({ "theme.yaml": y, "b/template.xlsx": book })), { yaml: YAML, template: undefined });
  assert.throws(() => readPackage(zipSync({ "theme.yaml": y, "a/theme.yaml": y })), /2つ以上/);
  assert.throws(() => readPackage(zipSync({ "../../theme.yaml": y })), /入っていません/);
  assert.throws(() => readPackage(zipSync({ "theme.yaml": new Uint8Array([0xff, 0xfe, 0]) })), /UTF-8/);
  assert.throws(() => readPackage(zipSync({ "theme.yaml": y, "x": new Uint8Array(21_000_000) })), /大きすぎます/);
  assert.throws(() => readPackage(bytes("x")), /zip を読み取れません/);
});

test("画像は、表示に使う部分だけを残す", () => {
  const meta = cleanImage(png(40, 40, chunk("eXIf", bytes("GPS")), "trail"));
  assert.ok(typeof meta !== "string" && meta.ext === "png" && meta.width === 40);
  assert.deepEqual(Buffer.from((meta as any).data), Buffer.from(png()));
  for (const bad of ["GIF89a", "<svg/>", "", "\x89PNG\r\n\x1a\n"]) assert.equal(typeof cleanImage(new Uint8Array(Buffer.from(bad, "latin1"))), "string", bad);
  const seg = (m: number, d: string) => Buffer.concat([Buffer.from([0xff, m, 0, d.length + 2]), Buffer.from(d, "latin1")]);
  const jpg = (...s: Buffer[]) => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8]), ...s, seg(0xdb, "q".repeat(65)), seg(0xc0, "\x08\x00\x10\x00\x20\x01\x01\x11\x00"), seg(0xc4, "h".repeat(20)), seg(0xda, "\x01\x01\x00\x00\x3f\x00"), Buffer.from([1, 2, 0xff, 0, 3, 0xff, 0xd9])]));
  const j = cleanImage(jpg(seg(0xe1, "Exif\0\0GPS"), seg(0xfe, "comment")));
  assert.ok(typeof j !== "string", String(j));
  assert.deepEqual([j.ext, j.width, j.height], ["jpeg", 32, 16]);
  assert.deepEqual(Buffer.from(j.data), Buffer.from(jpg()));
});
