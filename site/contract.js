/*
 * 候選版資料契約。建置（Node）與頁面（瀏覽器）共用同一份。
 *
 * 只接受以下欄位，多一個、少一個或重複都整份拒絕：
 *   {
 *     updatedAt: "2031-05-20T10:20:00+08:00",       送出查詢之前的時間
 *     range: { start, end },                        更新當天 00:00 起剛好 8 天
 *     slots: [{ status: "busy" | "possible", start, end }]
 *   }
 *
 * busy      來自明細，時間是預約的起訖。
 * possible  來自 30 分鐘摘要、明細沒有解釋的格子。只代表可能有預約，不是精確時間。
 * 兩者合起來也不保證完整，資料內沒有、也不接受「清單完整」這種欄位。
 *
 * 來源明細尚未查核，所以這一版「不存在」空閒：
 * status 為 free 會讓整份失效，也沒有任何欄位能打開空閒。沒寫到的時間一律是無法確認。
 */
(function (root) {
  "use strict";

  const MIN = 60 * 1000;
  const DAY = 24 * 60 * MIN;
  const TAIPEI = 8 * 60 * MIN;
  const LIMITS = { staleAfterMinutes: 45, clockSkewMinutes: 5, days: 8, maxSlots: 400, maxDepth: 20, snapshotChars: 100000 };
  const CELL = 30 * MIN;
  const STATUSES = ["busy", "possible"];
  const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/;

  class ContractError extends Error {
    constructor(code) { super(code); this.code = code; }
  }
  const fail = (code) => { throw new ContractError(code); };
  const attempt = (work) => {
    try { return { ok: true, code: null, value: work() }; } catch (e) {
      return { ok: false, code: e instanceof ContractError ? e.code : "UNREADABLE", value: null };
    }
  };

  const format = (ms) => new Date(ms + TAIPEI).toISOString().slice(0, 19) + "+08:00";
  const dayStart = (ms) => Math.floor((ms + TAIPEI) / DAY) * DAY - TAIPEI;

  function exactKeys(value, keys) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) fail("NOT_AN_OBJECT");
    const actual = Object.keys(value);
    if (actual.some((k) => !keys.includes(k))) fail("UNEXPECTED_FIELD");
    if (keys.some((k) => !actual.includes(k))) fail("MISSING_FIELD");
  }

  function parseTime(text) {
    if (typeof text !== "string" || !TIME.test(text)) fail("TIME_NOT_TAIPEI_FORMAT");
    const ms = Date.parse(text);
    if (Number.isNaN(ms) || format(ms) !== text) fail("TIME_INVALID");
    return ms;
  }

  function parseSnapshot(payload) {
    exactKeys(payload, ["updatedAt", "range", "slots"]);
    exactKeys(payload.range, ["start", "end"]);
    if (!Array.isArray(payload.slots)) fail("SLOTS_NOT_ARRAY");
    if (payload.slots.length > LIMITS.maxSlots) fail("TOO_MANY_SLOTS");

    const updatedAt = parseTime(payload.updatedAt);
    const start = parseTime(payload.range.start);
    const end = parseTime(payload.range.end);
    if (dayStart(updatedAt) !== start) fail("RANGE_NOT_FROM_UPDATE_DAY");
    if (end - start !== LIMITS.days * DAY) fail("RANGE_INCOMPLETE");

    const items = payload.slots.map((slot) => {
      exactKeys(slot, ["status", "start", "end"]);
      if (slot.status === "free") fail("FREE_NOT_ALLOWED");
      if (!STATUSES.includes(slot.status)) fail("STATUS_INVALID");
      const item = { status: slot.status, start: parseTime(slot.start), end: parseTime(slot.end) };
      if (item.end <= item.start) fail("SLOT_ORDER");
      if (item.start < start || item.end > end) fail("SLOT_OUTSIDE_RANGE");
      if (item.status === "possible" && ((item.start - start) % CELL || (item.end - start) % CELL)) fail("POSSIBLE_NOT_ON_GRID");
      return item;
    }).sort((a, b) => a.start - b.start || a.end - b.end);

    // 重複預約會讓忙碌時段重疊，合併即可；不同狀態重疊則是矛盾，整份失效。
    const slots = [];
    for (const item of items) {
      const last = slots[slots.length - 1];
      if (last && item.start < last.end && item.status !== last.status) fail("SLOT_CONFLICT");
      if (last && item.start <= last.end && item.status === last.status) last.end = Math.max(last.end, item.end);
      else slots.push(item);
    }
    return { updatedAt, range: { start, end }, slots };
  }

  // JSON.parse 會默默採用重複欄位的最後一個，因此另外掃描一次。
  function parseStrictJson(text, maxChars) {
    if (typeof text !== "string") fail("NOT_JSON");
    if (text.length > maxChars) fail("TOO_LARGE");
    let value;
    try { value = JSON.parse(text); } catch (e) { fail("NOT_JSON"); }
    const stack = [];
    let lastString = null;
    for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]:,]/g)) {
      if (token[0] === '"') { lastString = token; continue; }
      if (token === "{" || token === "[") {
        stack.push(token === "{" ? new Set() : null);
        if (stack.length > LIMITS.maxDepth) fail("TOO_DEEP");
      } else if (token === "}" || token === "]") {
        stack.pop();
      } else if (token === ":") {
        const key = JSON.parse(lastString);
        const seen = stack[stack.length - 1];
        if (seen.has(key)) fail("DUPLICATE_FIELD");
        seen.add(key);
      }
    }
    return value;
  }

  function freshness(updatedAt, now) {
    const age = (now - updatedAt) / MIN;
    if (!(age >= -LIMITS.clockSkewMinutes)) return "UPDATED_IN_FUTURE";
    return age <= LIMITS.staleAfterMinutes ? null : "STALE";
  }

  function serialize(value) {
    return {
      updatedAt: format(value.updatedAt),
      range: { start: format(value.range.start), end: format(value.range.end) },
      slots: value.slots.map((s) => ({ status: s.status, start: format(s.start), end: format(s.end) }))
    };
  }

  root.RoomContract = {
    LIMITS, format, dayStart, freshness, serialize,
    validate: (payload) => attempt(() => parseSnapshot(payload)),
    parseJson: (text, maxChars) => attempt(() => parseStrictJson(text, maxChars)),
    read: (text) => attempt(() => parseSnapshot(parseStrictJson(text, LIMITS.snapshotChars)))
  };
})(globalThis);
