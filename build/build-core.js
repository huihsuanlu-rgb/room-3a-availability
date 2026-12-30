/*
 * 發布前的判斷。純函式：不讀寫檔案、不連線、不輸出訊息。
 *
 * eventText：GitHub 事件檔的原始文字
 * live：目前線上的 snapshot.json，{ status: "none" | "text" | "error", text }
 *
 * 回傳 { code, snapshot }。只有 ACCEPTED 才有 snapshot，也才可以部署。
 * 其他情況不部署：線上舊頁會在 45 分鐘內自己變成無法確認。
 * code 是固定代碼，不含任何輸入內容，可以寫進日誌。
 */
(function (root) {
  "use strict";

  const EVENT_TYPE = "room-busy-v2";
  const EVENT_CHARS = 1000000;
  const reject = (code) => ({ code, snapshot: null });

  function decide(eventText, live, now) {
    const contract = root.RoomContract;
    const event = contract.parseJson(eventText, EVENT_CHARS);
    if (!event.ok) return reject(`EVENT_${event.code}`);
    if (event.value === null || typeof event.value !== "object" || event.value.action !== EVENT_TYPE) return reject("WRONG_EVENT");

    const next = contract.validate(event.value.client_payload);
    if (!next.ok) return reject(next.code);
    const problem = contract.freshness(next.value.updatedAt, now);
    if (problem) return reject(problem);

    // 重排：線上已有相同或較新的資料就不覆蓋。線上內容無效或來自未來時，不能拿來擋新資料。
    if (live.status === "text") {
      const current = contract.read(live.text);
      const usable = current.ok && contract.freshness(current.value.updatedAt, now) !== "UPDATED_IN_FUTURE";
      if (usable && current.value.updatedAt >= next.value.updatedAt) return reject("NOT_NEWER");
    } else if (live.status !== "none") {
      return reject("ORDER_UNKNOWN");
    }
    return { code: "ACCEPTED", snapshot: `${JSON.stringify(contract.serialize(next.value))}\n` };
  }

  root.RoomBuild = { EVENT_TYPE, decide };
})(globalThis);
