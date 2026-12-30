/*
 * 在 GitHub Actions 的 Node 執行，不需要任何套件。
 *
 * 環境變數：
 *   GITHUB_EVENT_PATH  事件檔（GitHub 提供）
 *   ROOM_PAGE_URL      目前頁面的網址，用來確認先後順序（倉庫變數）
 *   ROOM_OUT_DIR       輸出資料夾
 *
 * 日誌只印一行固定代碼。沒有通過就不產生網站，並讓這次執行失敗，部署因此不會進行。
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import "../site/contract.js";
import "./build-core.js";

// 只發布這些檔案，不整個資料夾複製。
const FILES = ["index.html", "styles.css", "contract.js", "availability.js", "view.js", "main.js", "images/xiaop-think.png"];

async function readLive(base) {
  if (!/^https:\/\/[^\s?#]+\/$/.test(base ?? "")) return { status: "error", text: null };
  try {
    const response = await fetch(`${base}snapshot.json?t=${Date.now()}`, {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000)
    });
    if (response.status === 404) return { status: "none", text: null }; // 第一次發布
    if (!response.ok) return { status: "error", text: null };
    return { status: "text", text: await response.text() };
  } catch {
    return { status: "error", text: null };
  }
}

let result = { code: "BUILD_FAILED", snapshot: null };
try {
  const eventText = readFileSync(process.env.GITHUB_EVENT_PATH, "utf8");
  const live = await readLive(process.env.ROOM_PAGE_URL);
  result = globalThis.RoomBuild.decide(eventText, live, Date.now());
  if (result.code === "ACCEPTED") {
    const out = process.env.ROOM_OUT_DIR;
    mkdirSync(`${out}/images`, { recursive: true });
    for (const name of FILES) copyFileSync(new URL(`../site/${name}`, import.meta.url), `${out}/${name}`);
    writeFileSync(`${out}/snapshot.json`, result.snapshot);
  }
} catch {
  result = { code: "BUILD_FAILED", snapshot: null }; // 不印原始錯誤，避免夾帶內容
}

console.log(`RESULT: ${result.code}`);
if (result.code !== "ACCEPTED") process.exitCode = 1;
