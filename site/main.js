/*
 * 頁面流程，使用裝置的真實時鐘。
 *
 * - 開啟時、回到頁面時、每 5 分鐘：重新讀取 snapshot.json。
 * - 每 15 秒：用目前時間重新判斷是否過期。
 * - 讀取失敗或驗證不通過：立即變成無法確認，不沿用先前內容。
 * - 讀到比看過的更舊的資料（快取或重排）：不採用。
 */
(function () {
  "use strict";

  const MIN = 60 * 1000;
  const RELOAD_EVERY = 5 * MIN;
  const TIMEOUT = 10 * 1000;
  const COPY = {
    missing: "讀取資料失敗",
    invalid: "資料未通過檢查",
    stale: "資料已過期",
    gap: "沒有足夠資料判斷",
    summary: "可能有預約"
  };

  const contract = window.RoomContract;
  let payload = null;
  let missing = "正在讀取資料";
  let newestSeen = -Infinity;
  let loadToken = 0;

  function render() {
    const view = window.Availability.evaluate(payload, Date.now());
    window.RoomView.render(view, { ...COPY, missing });
  }

  async function read() {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT);
    try {
      const response = await fetch(`snapshot.json?t=${Date.now()}`, {
        cache: "no-store", credentials: "omit", redirect: "error", signal: abort.signal
      });
      if (!response.ok) return { text: null };
      return { text: await response.text() };
    } catch (e) {
      return { text: null };
    } finally {
      clearTimeout(timer);
    }
  }

  async function load() {
    const token = ++loadToken;
    const { text } = await read();
    if (token !== loadToken) return;

    if (text === null) {
      payload = null;
      missing = COPY.missing;
    } else {
      const result = contract.read(text);
      if (!result.ok) {
        payload = null;
        missing = COPY.invalid;
      } else if (result.value.updatedAt >= newestSeen) {
        // 未來時間的資料不可拉高門檻，否則之後的正常資料都會被當成較舊。
        if (contract.freshness(result.value.updatedAt, Date.now()) !== "UPDATED_IN_FUTURE") newestSeen = result.value.updatedAt;
        payload = contract.serialize(result.value);
      } else if (payload === null) {
        missing = "只讀到較舊的資料";
      }
    }
    render();
  }

  render();
  load();
  setInterval(render, 15 * 1000);
  setInterval(() => { if (!document.hidden) load(); }, RELOAD_EVERY);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    render(); // 先用目前時間重新判斷，再讀新資料
    load();
  });
  // 從瀏覽器的上一頁快取回來時，計時器可能停過。
  window.addEventListener("pageshow", (e) => { if (e.persisted) { render(); load(); } });
})();
