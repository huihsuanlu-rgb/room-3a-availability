/*
 * 頁面流程，使用裝置的真實時鐘。
 *
 * - 開啟時、回到頁面時、每 5 分鐘：重新讀取 snapshot.json。
 * - 每 15 秒：用目前時間重新判斷是否過期。
 * - 讀取失敗或驗證不通過：立即變成無法確認，不沿用先前內容。
 * - 記住看過的最新快照，重開頁面後仍有效。若網路給了較舊的檔案（快取或重排），改用記住的那份；
 *   它一樣受 45 分鐘限制。只存已公開的時間資料。
 */
(function () {
  "use strict";

  const MIN = 60 * 1000;
  const RELOAD_EVERY = 5 * MIN;
  const TIMEOUT = 10 * 1000;
  const KEY = "room-3a-latest";
  const COPY = {
    missing: "讀取失敗",
    invalid: "資料異常",
    stale: "資料已過期",
    gap: "資料不完整"
  };

  const contract = window.RoomContract;
  let payload = null;
  let missing = "讀取中";
  let latest = recall();
  let loadToken = 0;

  // 未來時間的資料不可記住，否則之後的正常資料都會被當成較舊。
  function usable(value) {
    return contract.freshness(value.updatedAt, Date.now()) !== "UPDATED_IN_FUTURE";
  }
  function recall() {
    try {
      const result = contract.read(localStorage.getItem(KEY));
      return result.ok && usable(result.value) ? result.value : null;
    } catch (e) {
      return null; // 瀏覽器不允許儲存時，只在這次開啟期間記住
    }
  }
  function remember(value) {
    latest = value;
    try { localStorage.setItem(KEY, JSON.stringify(contract.serialize(value))); } catch (e) { /* 同上 */ }
  }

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
      return response.ok ? await response.text() : null;
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function load() {
    const token = ++loadToken;
    const text = await read();
    if (token !== loadToken) return;

    const result = text === null ? null : contract.read(text);
    if (!result || !result.ok) {
      payload = null;
      missing = result ? COPY.invalid : COPY.missing;
    } else {
      const older = latest && result.value.updatedAt < latest.updatedAt;
      if (!older && usable(result.value)) remember(result.value);
      payload = contract.serialize(older ? latest : result.value);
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
