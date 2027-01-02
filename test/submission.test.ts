import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CONSENT, CONSENTS, FIELDS, formUrl, metaYaml, parseSubmission, quote } from "../src/submission.ts";
import { checkSubmission, download } from "../scripts/check-submission.ts";
import { masugrid, parseYaml, root } from "../scripts/masugrid.ts";
import { checkTemplate, zipSync } from "../scripts/template.ts";
import { propose, readResult, type Api } from "../scripts/propose.ts";
import { check, checkYaml } from "../scripts/themes.ts";

// 投稿されるテーマと名前が重なると、掲載のたびに動くこのテストが止まる。使われそうにない名前にしておく
const YAML = 'name: 検査のための仮の名前\nextends: standard\ntext: { color: "203020" }\n';
const ZIP_URL = "https://github.com/user-attachments/files/123/theme.zip";
const body = (o: Partial<Record<string, string>> = {}, checks = "xxxx") => [
  ["英数字の名前", o.id ?? "zz-only-for-test"], ["テーマの名前", o.name ?? "検査のための仮の名前"], ["説明", o.summary ?? "淡い緑"], ["向く文書", o.use ?? "手順書に"],
  ["テーマの YAML", o.yaml === "" ? "_No response_" : `\`\`\`yaml\n${o.yaml ?? YAML}\n\`\`\``], ["Excel テンプレート付きのテーマ（zip）", o.zip ?? "_No response_"], ["確認", [...checks].map((c) => `- [${c}] はい`).join("\n")],
].map(([k, v]) => `### ${k}\n\n${v}`).join("\n\n");
const event = (b: string, action = "opened", login = "someone") => ({
  action, issue: { number: 7, state: action === "closed" ? "closed" : "open", body: b, user: { login } },
  repository: { full_name: "ibuki-aizawa/masugrid-themes", default_branch: "main", owner: { login: "ibuki-aizawa" } },
});

test("投稿フォームの id と見出しは、読む側とそろっている", async () => {
  const form = parseYaml(await readFile(join(root, ".github/ISSUE_TEMPLATE/theme.yml"), "utf8")) as any;
  const fields = form.body.filter((f: any) => f.type !== "markdown");
  assert.deepEqual(fields.slice(0, -1).map((f: any) => ({ id: f.id, label: f.attributes.label })), FIELDS);
  assert.equal(fields.at(-1).attributes.label, CONSENT);
  assert.equal(fields.at(-1).attributes.options.length, CONSENTS);
  assert.ok(fields.at(-1).attributes.options.every((o: any) => o.required));
  const workflow = await readFile(join(root, ".github/workflows/submission.yml"), "utf8");
  assert.ok(workflow.includes(`'### ${FIELDS.find((f) => f.id === "yaml")!.label}'`));
});
test("自動処理の設定は、投稿の文字をシェルに差し込まない", async () => {
  const w = parseYaml(await readFile(join(root, ".github/workflows/submission.yml"), "utf8")) as any;
  assert.deepEqual(w.permissions, {});
  assert.deepEqual(w.jobs.check.permissions, { contents: "read" });
  for (const job of Object.values<any>(w.jobs)) for (const step of job.steps) {
    assert.ok(!/\$\{\{/.test(step.run ?? ""), step.run);
    for (const v of Object.values(step.env ?? {})) assert.equal(v, "${{ github.token }}");
  }
});
test("投稿の文章から、欄の中身を取り出す", () => {
  const s = parseSubmission(body().replaceAll("\n", "\r\n"), "someone")!;
  assert.deepEqual(s, { id: "zz-only-for-test", name: "検査のための仮の名前", summary: "淡い緑", use: "手順書に", yaml: YAML, author: "@someone", agreed: true });
  assert.equal(parseSubmission(body({}, "xxx "), "someone")!.agreed, false);
  assert.equal(parseSubmission("### テーマの YAML\n\nx", "someone"), undefined);
  assert.equal(parseSubmission(body(), "app[bot]"), undefined);
  // YAML の中の見出しや囲みは、YAML の一部として読む
  const tricky = 'name: a\n# ```\n### 確認\n\n- [x] a\n- [x] b\n- [x] c\n- [x] d\n\n### Excel テンプレート付きのテーマ（zip）\n\n[a.zip](https://github.com/user-attachments/files/9/a.zip)\n';
  assert.equal(parseSubmission(body({ yaml: tricky }, "    "), "someone")!.yaml, tricky);
  assert.equal(parseSubmission(body({ yaml: tricky }, "    "), "someone")!.agreed, false);
  assert.equal(parseSubmission(body({ yaml: tricky }), "someone")!.zip, undefined);
});
test("添えた zip は、GitHub に置かれた1つだけを受け取る", () => {
  const zip = (v: string, yaml = "") => { const s = parseSubmission(body({ yaml, zip: v }), "someone")!; return [s.zip, s.yaml]; };
  assert.deepEqual(zip(`[theme.zip](${ZIP_URL})`), [ZIP_URL, ""]);
  assert.deepEqual(zip(ZIP_URL, YAML), [ZIP_URL, YAML]);
  for (const bad of ["[a.zip](https://example.com/a.zip)", "https://github.com.example.com/user-attachments/files/1/a.zip", "https://github.com/user-attachments/files/1/a.xlsx", `${ZIP_URL} https://github.com/user-attachments/files/124/b.zip`, "https://github.com/user-attachments/files/../../a.zip", "x"]) assert.deepEqual(zip(bad), ["", ""], bad);
});
test("meta.yaml には、値がどんな文字でもそのまま入る", async () => {
  const s = parseSubmission(body({ summary: '"x"\\: {a: 1} # &a *b' }), "someone")!;
  assert.deepEqual(parseYaml(metaYaml(s, [1, 6])), { name: "検査のための仮の名前", summary: '"x"\\: {a: 1} # &a *b', use: "手順書に", author: "@someone", pages: [1, 6] });
  await check(s.id, s.yaml, metaYaml(s, [1, 6]));
});
test("投稿された文字は、囲みの外に出ない", () => {
  const q = quote("a\n````\n@someone ![x](https://example.com)\n`````");
  assert.ok(q.startsWith("``````text\n") && q.endsWith("\n``````"));
  assert.ok(quote("あ".repeat(9000)).length < 3100);
});
test("フォームを開く住所に、欄の中身が入る", () => {
  const u = new URL(formUrl({ theme_id: "a-b", theme_name: "あ & い", summary: "説明", use: "用途", yaml: "name: あ & い\n# x\n" }));
  assert.equal(u.origin + u.pathname, "https://github.com/ibuki-aizawa/masugrid-themes/issues/new");
  assert.equal(u.searchParams.get("template"), "theme.yml");
  assert.equal(u.searchParams.get("yaml"), "name: あ & い\n# x\n");
});
test("決まりに合わない投稿は、直す所を全部示して止まる", async () => {
  const bad: [string, RegExp[]][] = [
    [body({ id: "../../.github/workflows/x" }), [/英数字の名前/]],
    [body({ id: "$(curl example.com)" }), [/英数字の名前/]],
    [body({ id: "minimal" }), [/同じ名前/]],
    [body({ id: "mono" }), [/同じ名前/]],
    [body({ name: "ＭＩＮＩＭＡＬ", yaml: "name: ＭＩＮＩＭＡＬ" }), [/テーマの名前: 同じ名前/]],
    [body({ name: "別の名前" }), [/YAML の name と同じ/]],
    [body({ summary: "a\nb" }), [/説明/]],
    [body({ summary: "_No response_", use: "長".repeat(41) }, "x xx"), [/確認/, /説明/, /向く文書/]],
    [body({ yaml: "name: 検査のための仮の名前\nexcelTemplate: ../../secret.xlsx" }), [/excelTemplate/]],
    [body({ yaml: "" }), [/貼り付けるか、zip/]],
    [body({ yaml: "", zip: "https://example.com/a.zip" }), [/1つだけ/]],
    [body({ yaml: "name: 検査のための仮の名前\nextends: [standard]" }), [/extends/]],
    [body({ yaml: "name: 検査のための仮の名前\nextends: /etc/passwd" }), [/extends/]],
    [body({ yaml: "name: 検査のための仮の名前\nextends: __proto__" }), [/extends/]],
    [body({ yaml: "extends: mono" }), [/name\(テーマの名前\)/]],
    [body({ yaml: "name: 検査のための仮の名前 # \u202e" }), [/目に見えない/]],
    [body({ yaml: "name: [" }), [/YAML として読めません/]],
    [body({ yaml: `name: 検査のための仮の名前\na: &a [x,x,x,x,x,x,x,x,x]\n${"bcdefghi".split("").map((c, i) => `${c}: &${c} [${Array(9).fill(`*${"abcdefgh"[i]}`).join(",")}]`).join("\n")}` }), [/YAML/]],
    [body({ yaml: `name: 検査のための仮の名前\n# ${"x".repeat(20_000)}` }), [/20 KB/]],
    [body({ yaml: 'name: 検査のための仮の名前\nmermaid: { variables: { fontFamily: "x; } body { background: url(//example.com)" } }' }), [/fontFamily/]],
    [body({ yaml: "name: 検査のための仮の名前\n__proto__: { polluted: true }" }), [/YAML/]],
    ["### テーマの YAML\n\n見出しを消した投稿", [/投稿フォームの形/]],
  ];
  for (const [b, messages] of bad) {
    const { result, png } = await checkSubmission(event(b));
    assert.equal(result.ok, false, b);
    assert.equal(png, undefined);
    assert.equal(result.problems.length, messages.length, `${b}\n${result.problems.join("\n")}`);
    messages.forEach((m, i) => assert.match(result.problems[i]!, m));
  }
  assert.equal(({} as any).polluted, undefined);
});

const book = new Uint8Array(await readFile(join(masugrid, "examples/themes/customer.xlsx")));
const WITH = YAML + "excelTemplate: template.xlsx\n", enc = (s: string) => new TextEncoder().encode(s);
test("zip の投稿は、中のテーマを検査し、作り直した Excel とサンプルを返す", async () => {
  const b = body({ yaml: "", zip: `[theme.zip](${ZIP_URL})` });
  const asked: string[] = [];
  // サンプルの画像は Chrome と LibreOffice が要るので、ここでは渡した中身だけを見る
  let drawn: Uint8Array | undefined;
  const r = await checkSubmission(event(b), async (u) => { asked.push(u); return zipSync({ "t/theme.yaml": enc(WITH.replaceAll("\n", "\r\n")), "t/template.xlsx": book }); }, async (yaml, theme, pages, template) => {
    assert.deepEqual([yaml, theme.name, pages], [WITH, "検査のための仮の名前", undefined]);
    drawn = template!.data;
    return { png: enc("png"), total: 9, pages: [1, 6] };
  });
  assert.deepEqual(asked, [ZIP_URL]);
  assert.deepEqual(r.result.problems, []);
  assert.equal(r.yaml, WITH);
  assert.notDeepEqual(r.template, book);
  assert.deepEqual(checkTemplate(r.template!, await checkYaml(WITH, true)).removed, []);
  assert.deepEqual(drawn, r.template); // 画像は、届いたファイルでなく、作り直したほうから作る
  assert.deepEqual([r.png, r.result.pages, r.result.total], [enc("png"), [1, 6], 9]);
  assert.ok(r.result.template!.texts.length > 5 && r.result.template!.removed.length && r.result.template!.images.length === 1);
});
test("決まりに合わない zip の投稿は、直す所を示して止まる", async () => {
  const bad: [Uint8Array | undefined, RegExp, string?][] = [
    [undefined, /見つかりません/],
    [enc("x"), /zip を読み取れません/],
    [zipSync({ "theme.yaml": enc(WITH) }), /template\.xlsx/],
    [zipSync({ "theme.yaml": enc(YAML), "template.xlsx": book }), /excelTemplate/],
    [zipSync({ "theme.yaml": enc(WITH), "template.xlsx": enc("x") }), /Excel テンプレート: /],
    [zipSync({ "theme.yaml": enc(WITH), "template.xlsx": book }), /中身が違います/, YAML],
  ];
  for (const [zip, message, yaml = ""] of bad) {
    const { result, png, template } = await checkSubmission(event(body({ yaml, zip: ZIP_URL })), async () => zip);
    assert.equal(result.problems.length, 1, `${message} ${result.problems}`);
    assert.match(result.problems[0]!, message);
    assert.ok(!png && !template);
  }
});
test("zip を受け取るときは、GitHub の外へ行かず、大きすぎるものは途中でやめる", async () => {
  const real = globalThis.fetch, seen: [string, any][] = [];
  const answers: Record<string, () => Response> = {
    [ZIP_URL]: () => new Response(null, { status: 302, headers: { location: "https://objects.githubusercontent.com/x" } }),
    "https://objects.githubusercontent.com/x": () => new Response("zip"),
    "https://github.com/out": () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }),
    "https://github.com/gone": () => new Response(null, { status: 404 }),
    "https://github.com/big": () => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1_000_000)); } })),
  };
  globalThis.fetch = (async (u: string, o: any) => { seen.push([u, o]); return answers[u]!(); }) as any;
  try {
    assert.equal(new TextDecoder().decode(await download(ZIP_URL)), "zip");
    await assert.rejects(download("https://github.com/out"), /GitHub の外/);
    assert.equal(await download("https://github.com/gone"), undefined);
    assert.equal((await download("https://github.com/big"))!.length, 3_000_000);
  } finally { globalThis.fetch = real; }
  assert.ok(seen.every(([u, o]) => u.startsWith("https://") && !o.headers.authorization));
});

/** GitHub の代わり。呼ばれたものを記録する */
function fake(o: { open?: number[]; fail?: string } = {}) {
  const calls: { method: string; path: string; body?: any }[] = [];
  const api: Api = async (method, path, body) => {
    calls.push({ method, path, body });
    const p = path.replace("/repos/ibuki-aizawa/masugrid-themes", "");
    if (o.fail === `${method} ${p}`) throw Object.assign(new Error("no"), { status: 403 });
    if (p.startsWith("/pulls?")) return (o.open ?? []).map((number) => ({ number }));
    if (p.startsWith("/contents/") || (method === "PATCH" && p.startsWith("/git/refs"))) throw Object.assign(new Error("no"), { status: 404 });
    if (p.startsWith("/git/ref/")) return { object: { sha: "base" } };
    if (p === "/git/commits/base") return { tree: { sha: "tree" } };
    if (p === "/pulls") return { number: 8 };
    return { sha: "new" };
  };
  return { api, calls, said: () => calls.filter((c) => c.path.endsWith("/comments")).map((c) => c.body.body as string), did: (m: string, p: RegExp) => calls.filter((c) => c.method === m && p.test(c.path)) };
}
const good = { result: { ok: true, problems: [], pages: [1, 6] as [number, number], total: 10, texts: ["footer.left: ```\n@all"] }, png: Buffer.from("89504e470d0a1a0a", "hex") };

test("検査を通った投稿は、3つのファイルだけの掲載の依頼になる", async () => {
  const f = fake();
  await propose(event(body()), good, f.api);
  const tree = f.did("POST", /git\/trees$/)[0]!.body.tree;
  assert.deepEqual(tree.map((t: any) => [t.path, t.mode]), ["theme.yaml", "meta.yaml", "preview.png"].map((n) => [`themes/zz-only-for-test/${n}`, "100644"]));
  assert.equal(tree[0].content, YAML);
  await checkYaml(tree[0].content);
  assert.equal(f.did("POST", /git\/refs$/)[0]!.body.ref, "refs/heads/submission/issue-7");
  const pull = f.did("POST", /\/pulls$/)[0]!.body;
  assert.equal(pull.title, "テーマを追加: zz-only-for-test");
  assert.match(pull.body, /Closes #7/);
  assert.match(pull.body, /````text\nfooter\.left: ```\n@all\n````/);
  assert.match(f.said()[0]!, /#8/);
});
test("Excel テンプレート付きの投稿は、中身の全部を見せて、4つのファイルの依頼になる", async () => {
  const f = fake(), template = Buffer.from("504b0304aa", "hex");
  const texts = Array.from({ length: 300 }, (_, i) => `表紙 A${i}: ${"あ".repeat(15)}`);
  const zip = { ...good, yaml: WITH, template, result: { ...good.result, template: { texts, images: ["表紙 B3: PNG"], removed: ["```\n@all"] } } };
  const e = event(body({ yaml: "", zip: ZIP_URL }));
  await propose(e, zip, f.api);
  const tree = f.did("POST", /git\/trees$/)[0]!.body.tree;
  assert.deepEqual(tree.map((t: any) => t.path.split("/").pop()), ["theme.yaml", "meta.yaml", "preview.png", "template.xlsx"]);
  assert.equal(tree[0].content, WITH);
  assert.ok(f.did("POST", /git\/blobs$/).some((c) => c.body.content === template.toString("base64")));
  const text = f.did("POST", /\/pulls$/)[0]!.body.body;
  for (const t of texts) assert.ok(text.includes(t), t);
  assert.ok(text.includes("表紙 B3: PNG") && text.includes("````text\n- ```\n@all\n````"));
  assert.ok(text.length < 65_536);
  // zip のある投稿の結果と、ない投稿の結果を取り違えない
  for (const [ev, r] of [[event(body()), zip], [e, good]] as const) await assert.rejects(propose(ev, r, fake().api));
});
test("直した投稿は、同じ依頼を新しくする。通らなくなったら閉じる", async () => {
  const f = fake({ open: [8] });
  await propose(event(body(), "edited"), good, f.api);
  assert.equal(f.did("POST", /\/pulls$/).length, 0);
  assert.equal(f.did("PATCH", /\/pulls\/8$/)[0]!.body.title, "テーマを追加: zz-only-for-test");
  const g = fake({ open: [8] });
  await propose(event(body(), "edited"), { result: { ...good.result, ok: false, problems: ["```\n@all"] } }, g.api);
  assert.deepEqual(g.did("PATCH", /\/pulls\/8$/)[0]!.body, { state: "closed" });
  assert.match(g.said()[0]!, /````text\n- ```\n  @all\n````/);
  assert.equal(g.did("POST", /git\//).length, 0);
});
test("取り下げた投稿は、依頼と枝を片付ける。何も書かない", async () => {
  const f = fake({ open: [8] });
  await propose(event(body(), "closed"), undefined, f.api);
  assert.deepEqual(f.did("PATCH", /\/pulls\/8$/)[0]!.body, { state: "closed" });
  assert.equal(f.did("DELETE", /submission\/issue-7$/).length, 1);
  assert.equal(f.said().length, 0);
});
test("検査が止まったときと、依頼を作れないときは、投稿者に知らせて失敗にする", async () => {
  const f = fake();
  await assert.rejects(propose(event(body()), undefined, f.api));
  assert.match(f.said()[0]!, /途中で止まりました/);
  const g = fake({ fail: "POST /pulls" });
  await assert.rejects(propose(event(body()), good, g.api));
  assert.match(g.said()[0]!, /検査を通りました/);
});
test("検査の結果は、形と画像を確かめてから使う", async () => {
  const dir = await mkdtemp(join(tmpdir(), "result-"));
  assert.equal(await readResult(dir), undefined);
  const put = (r: object, png: string) => Promise.all([writeFile(join(dir, "result.json"), JSON.stringify(r)), writeFile(join(dir, "preview.png"), png, "latin1")]);
  await put(good.result, "\x89PNG\r\n\x1a\nxx");
  assert.ok((await readResult(dir))?.png);
  await put(good.result, "<svg onload=alert(1)>");
  assert.equal(await readResult(dir), undefined);
  // Excel テンプレートは、中身の一覧とそろっているときだけ使う
  const template = { texts: ["a"], images: [], removed: [] };
  await put({ ...good.result, template }, "\x89PNG\r\n\x1a\nxx");
  assert.equal(await readResult(dir), undefined);
  await writeFile(join(dir, "theme.yaml"), WITH);
  await writeFile(join(dir, "template.xlsx"), "PK\x03\x04");
  const r = await readResult(dir);
  assert.equal(r?.yaml, WITH);
  assert.equal(r?.template?.length, 4);
  await put(good.result, "\x89PNG\r\n\x1a\nxx");
  assert.equal(await readResult(dir), undefined);
  await writeFile(join(dir, "template.xlsx"), "MZ");
  await put({ ...good.result, template }, "\x89PNG\r\n\x1a\nxx");
  assert.equal(await readResult(dir), undefined);
  await put({ ...good.result, pages: ["1\nauthor: x", 2] }, "\x89PNG\r\n\x1a\nxx");
  assert.equal(await readResult(dir), undefined);
});
