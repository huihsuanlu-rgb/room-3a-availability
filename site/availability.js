/*
 * 忙閒判斷。輸入是未受信任的資料，一律先經過 RoomContract 驗證。
 *
 * 資料有效、未過期且在查詢範圍內時：列出的預約是 busy，其他時間是 free。
 * 沒取得、驗證不通過、過期或超出範圍：一律 unknown。
 * 這裡只看 Outlook 的預約，不代表房間裡有沒有人。
 *
 * reason：null | "missing"（沒取得）| "invalid"（驗證不通過）| "stale"（過期）| "gap"（超出查詢範圍）
 */
(function (root) {
  "use strict";

  const MIN = 60 * 1000;
  const DAY = 24 * 60 * MIN;
  const DAYS_SHOWN = 8;

  // 產生涵蓋 [start, end) 的連續時間軸。value 為 null 時全部是 unknown。
  function timeline(value, start, end) {
    const out = [];
    const push = (state, from, to) => {
      const last = out[out.length - 1];
      if (to <= from) return;
      if (last && last.state === state) last.end = to;
      else out.push({ state, start: from, end: to });
    };
    if (!value) return [{ state: "unknown", start, end }];
    const { range } = value;
    push("unknown", Math.min(start, range.start), range.start);
    let cursor = range.start;
    for (const s of value.slots) {
      push("free", cursor, s.start);
      push("busy", s.start, s.end);
      cursor = s.end;
    }
    push("free", cursor, range.end);
    push("unknown", range.end, end);
    return clip(out, start, end);
  }

  function clip(line, start, end) {
    return line
      .filter((s) => s.end > start && s.start < end)
      .map((s) => ({ state: s.state, start: Math.max(s.start, start), end: Math.min(s.end, end) }));
  }

  function evaluate(payload, now) {
    const contract = root.RoomContract;
    const result = payload === null || payload === undefined ? null : contract.validate(payload);

    let reason = null;
    let value = result && result.value;
    if (!result) reason = "missing";
    else if (!result.ok) reason = "invalid";
    else {
      const problem = contract.freshness(value.updatedAt, now);
      if (problem === "STALE") reason = "stale";
      else if (problem) { reason = "invalid"; value = null; }
    }

    const today = contract.dayStart(now);
    const lineEnd = today + DAYS_SHOWN * DAY;
    const line = timeline(reason ? null : value, today, lineEnd);

    const makeDay = (start) => {
      const slots = clip(line, start, start + DAY);
      const none = slots.every((s) => s.state === "unknown");
      return { start, end: start + DAY, known: !none, slots };
    };

    const index = line.findIndex((s) => s.start <= now && now < s.end);
    const current = line[index];
    const next = line[index + 1];
    if (!reason && current.state === "unknown") reason = "gap";

    const updatedAt = value ? value.updatedAt : null;
    return {
      state: reason ? "unknown" : current.state,
      reason,
      code: result ? result.code : null,
      until: reason || !next ? null : current.end,
      nextState: reason || !next ? null : next.state,
      now, updatedAt,
      ageMinutes: updatedAt === null ? null : (now - updatedAt) / MIN,
      today: makeDay(today),
      days: Array.from({ length: DAYS_SHOWN - 1 }, (_, i) => makeDay(today + (i + 1) * DAY))
    };
  }

  root.Availability = { evaluate };
})(globalThis);
