/*
 * 忙閒判斷。輸入是未受信任的資料，一律先經過 RoomContract 驗證。
 *
 * 時間軸有三種結果：明細列出的預約是 busy、摘要推測的是 possible、其他一律 unknown。
 * 沒有任何輸入能讓這裡產生「空閒」。目前狀態只會是 busy 或 unknown：
 * 此刻落在 possible 時，狀態仍是 unknown，只把原因標為 summary。
 * 過期或失敗時不使用任何時段，全部是 unknown。
 *
 * reason：null | "missing"（沒取得）| "invalid"（驗證不通過）| "stale"（過期）| "gap"（此刻沒有明確狀態）
 *         | "summary"（此刻只有摘要標示可能有預約）
 */
(function (root) {
  "use strict";

  const MIN = 60 * 1000;
  const DAY = 24 * 60 * MIN;
  const DAYS_SHOWN = 8;

  // 產生涵蓋 [start, end) 的連續時間軸，沒有資料的部分補 unknown。
  function timeline(slots, start, end) {
    const out = [];
    const push = (state, from, to) => {
      const last = out[out.length - 1];
      if (to <= from) return;
      if (last && last.state === state) last.end = to;
      else out.push({ state, start: from, end: to });
    };
    let cursor = start;
    for (const s of slots) {
      const from = Math.max(s.start, start);
      const to = Math.min(s.end, end);
      if (to <= from) continue;
      push("unknown", cursor, from);
      push(s.status === "busy" || s.status === "possible" ? s.status : "unknown", from, to);
      cursor = to;
    }
    push("unknown", cursor, end);
    return out;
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
    const line = timeline(value && !reason ? value.slots : [], today, lineEnd);

    const makeDay = (start) => {
      const slots = clip(line, start, start + DAY);
      const none = slots.every((s) => s.state === "unknown");
      return { start, end: start + DAY, known: !none, slots };
    };

    const index = line.findIndex((s) => s.start <= now && now < s.end);
    const current = line[index];
    const next = line[index + 1];
    if (!reason && current.state !== "busy") reason = current.state === "possible" ? "summary" : "gap";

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
