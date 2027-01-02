// Excel テンプレートの検査に、Masugrid の読み書きの部品を渡す。
import { pathToFileURL } from "node:url";
import { createTemplateCheck, readPackage as read, unpack as open } from "../src/template.ts";
import { from, need } from "./masugrid.ts";

export const { unzipSync, zipSync } = await import(pathToFileURL(need.resolve("fflate")).href);
const [{ readTemplate }, { writeXlsx }] = await Promise.all([from("src/template.ts"), from("src/xlsx.ts")]);
export const checkTemplate = createTemplateCheck({ readTemplate, writeXlsx, unzipSync });
export const readPackage = (data: Uint8Array) => read(data, unzipSync);
export const unpack = (data: Uint8Array) => open(data, unzipSync);
