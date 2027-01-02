// 投稿のページ。YAML をその場で検査し、サンプルに当てて見せてから、GitHub の投稿フォームを埋めて開く。このページからは何も送らない。
import "masugrid/web/zod.ts"; // いちばん先に読み込む
import { builtinThemes, convert, resolveTheme } from "masugrid/src/index.ts";
import { drawSheet, readSheets } from "masugrid/web/preview.ts";
import { parse as parseYaml } from "yaml";
import { createYamlCheck, idProblem, textProblem } from "../src/check.ts";
import { fillRevisions } from "../src/sample.ts";
import { formUrl } from "../src/submission.ts";

declare const SAMPLE: string;
declare const LISTED: { id: string; name: string }[];
/** これより長い住所は GitHub が受け取らないおそれがあるので、YAML は貼り付けてもらう */
const MAX_URL = 7000;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const yaml = $<HTMLTextAreaElement>("yaml"), picker = $<HTMLInputElement>("picker"), drop = $("drop");
const yamlMessage = $("yaml-message"), formMessage = $("form-message"), after = $("after"), name = $("theme_name");
const tabs = $("tabs"), stage = $("stage"), send = $<HTMLButtonElement>("send");
const inputs = { theme_id: $<HTMLInputElement>("theme_id"), summary: $<HTMLInputElement>("summary"), use: $<HTMLInputElement>("use") };
const guide = stage.firstElementChild!, afterText = after.textContent;
const checkYaml = createYamlCheck({ builtinThemes, resolveTheme, parseYaml });
const fold = (v: string) => v.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
const taken = [...LISTED, ...Object.keys(builtinThemes).map((id) => ({ id, name: id }))];

function say(el: HTMLElement, text: string, isError = false): void {
  el.textContent = text;
  el.classList.toggle("is-error", isError);
}

let themeName = "", yamlProblem = "YAML を選んでください", idTyped = false, turn = 0;

/** もう使われている名前なら、後ろに番号を付けて空いているものにする */
function freeId(id: string): string {
  let out = id;
  for (let n = 2; taken.some((t) => t.id === out); n++) out = `${id.slice(0, 36)}-${n}`;
  return out;
}

function clearPreview(): void {
  tabs.hidden = true;
  stage.replaceChildren(guide);
}

/** シートを、枠の幅に収まる大きさまで縮める */
function fit(): void {
  const sheet = stage.querySelector<HTMLElement>(".sheet");
  if (!sheet) return;
  const k = Math.min(1, stage.clientWidth / parseFloat(sheet.style.width));
  sheet.style.transform = `scale(${k})`;
  sheet.style.marginBottom = `${parseFloat(sheet.style.height) * (k - 1)}px`;
}
new ResizeObserver(fit).observe(stage);

function showSheets(xlsx: Uint8Array): void {
  const sheets = readSheets(xlsx);
  const show = (i: number) => {
    [...tabs.children].forEach((t, k) => {
      t.setAttribute("aria-selected", String(k === i));
      (t as HTMLElement).tabIndex = k === i ? 0 : -1;
    });
    stage.setAttribute("aria-label", `サンプルの${sheets[i]!.name}`);
    stage.replaceChildren(drawSheet(sheets[i]!));
    stage.scrollTo(0, 0);
    fit();
  };
  tabs.replaceChildren(...sheets.map((s, i) => {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.role = "tab";
    tab.textContent = s.name;
    tab.setAttribute("aria-controls", "stage");
    tab.onclick = () => show(i);
    tab.onkeydown = (e) => {
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: sheets.length - 1 }[e.key];
      if (next === undefined || !sheets[next]) return;
      e.preventDefault();
      show(next);
      (tabs.children[next] as HTMLElement).focus();
    };
    return tab;
  }));
  tabs.hidden = false;
  show(0);
}

/** YAML を検査し、サンプルを作り直す。打っている途中の古い結果は捨てる */
async function update(): Promise<void> {
  const mine = ++turn, text = yaml.value;
  say(formMessage, "", true);
  themeName = "";
  try {
    if (!text.trim()) { yamlProblem = "YAML を選んでください"; say(yamlMessage, ""); clearPreview(); return; }
    const theme = await checkYaml(text);
    if (taken.some((t) => fold(t.name) === fold(theme.name))) throw new Error(`「${theme.name}」という名前のテーマは、もうあります。YAML の name を変えてください`);
    const warnings: string[] = [];
    const xlsx = await convert(fillRevisions(SAMPLE, theme), {
      theme: "theme.yaml", loadFile: async () => new TextEncoder().encode(text), renderDiagrams: async () => [], onWarning: (m) => { warnings.push(m); },
    });
    if (mine !== turn) return;
    if (warnings.length) throw new Error(warnings.join("\n"));
    yamlProblem = "";
    themeName = theme.name;
    const id = theme.name.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 40);
    if (!idTyped) inputs.theme_id.value = idProblem(id) ? "" : freeId(id);
    say(yamlMessage, "この YAML は使えます。サンプルのプレビューを確かめてください。図は、プレイグラウンドでこの YAML を開くと見られます。");
    showSheets(xlsx);
  } catch (e) {
    if (mine !== turn) return;
    yamlProblem = "YAML を直してください";
    say(yamlMessage, (e as Error).message, true);
    clearPreview();
  } finally {
    if (mine === turn) name.textContent = themeName || "YAML の name が入ります";
    name.classList.toggle("is-set", !!themeName);
  }
}

async function open(file: File | undefined): Promise<void> {
  if (!file) return;
  if (!/\.ya?ml$/i.test(file.name)) { say(yamlMessage, `${file.name} は使えません。拡張子が .yaml か .yml のファイルを選んでください。`, true); return; }
  if (file.size > 100_000) { say(yamlMessage, "ファイルが大きすぎます。20 KB までにしてください。", true); return; }
  try { yaml.value = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()); }
  catch { say(yamlMessage, "テキストを読めません。UTF-8 で保存し直してください。", true); return; }
  yaml.scrollTop = 0;
  await update();
}

$("open").onclick = () => picker.click();
picker.onchange = async () => { await open(picker.files?.[0]); picker.value = ""; };
drop.ondragover = (e) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); drop.classList.add("is-over"); } };
drop.ondragleave = (e) => { if (!drop.contains(e.relatedTarget as Node | null)) drop.classList.remove("is-over"); };
drop.ondrop = (e) => {
  drop.classList.remove("is-over");
  if (!e.dataTransfer?.files.length) return;
  e.preventDefault();
  void open(e.dataTransfer.files[0]);
};
let timer = 0;
yaml.oninput = () => { clearTimeout(timer); yamlProblem = "YAML を確かめています。少し待って、もう一度押してください"; timer = window.setTimeout(update, 400); };
inputs.theme_id.oninput = () => { idTyped = !!inputs.theme_id.value; };

function problems(): [HTMLElement, string][] {
  const out: [HTMLElement, string][] = [];
  if (yamlProblem) out.push([yaml, yamlProblem]);
  const id = inputs.theme_id.value.trim(), bad = idProblem(id);
  if (bad) out.push([inputs.theme_id, `英数字の名前は、${bad}`]);
  else if (taken.some((t) => t.id === id)) out.push([inputs.theme_id, `英数字の名前「${id}」は、もう使われています`]);
  for (const [key, label] of [["summary", "説明"], ["use", "向く文書"]] as const) {
    const wrong = textProblem(key, inputs[key].value.trim());
    if (wrong) out.push([inputs[key], `${label}は、${wrong}`]);
  }
  return out;
}

$<HTMLFormElement>("form").onsubmit = async (e) => {
  e.preventDefault();
  const found = problems();
  for (const el of [yaml, ...Object.values(inputs)]) el.setAttribute("aria-invalid", String(found.some(([f]) => f === el)));
  say(formMessage, found.map(([, m]) => m).join("\n"), true);
  after.textContent = afterText;
  if (found.length) { found[0]![0].focus(); return; }
  const values = { theme_id: inputs.theme_id.value.trim(), theme_name: themeName, summary: inputs.summary.value.trim(), use: inputs.use.value.trim(), yaml: yaml.value };
  let url = formUrl(values);
  if (url.length > MAX_URL) {
    url = formUrl({ ...values, yaml: "" });
    try { await navigator.clipboard.writeText(yaml.value); after.textContent = "YAML が長いので、コピーしておきました。開いたフォームの「テーマの YAML」の欄に貼り付けてください。"; }
    catch { after.textContent = "YAML が長いので、フォームには入れていません。上の欄の YAML をコピーして、「テーマの YAML」の欄に貼り付けてください。"; }
    after.classList.add("is-strong");
  }
  window.open(url, "_blank", "noopener");
};
/** Masugrid Studio から、住所の # の後ろに付けて渡されたテーマ。サーバーには送られない。受け取ったら住所から消す */
const handed = /^#theme=(.+)$/.exec(location.hash)?.[1];
if (handed) {
  history.replaceState(null, "", location.pathname + location.search);
  try { yaml.value = decodeURIComponent(handed); }
  catch { say(yamlMessage, "テーマを受け取れませんでした。Masugrid Studio で、もう一度「投稿ページへ進む」を押してください。", true); }
}
if (yaml.value) void update(); // 受け取ったとき、戻るボタンで開き直したとき
send.disabled = false;
