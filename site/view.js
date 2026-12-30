(function () {
  "use strict";

  const MIN = 60 * 1000;
  const HOUR = 60 * MIN;
  const TAIPEI = 8 * HOUR;
  const BAR_START = 8;
  const BAR_END = 20;
  const WEEKDAYS = "日一二三四五六";

  const $ = (id) => document.getElementById(id);

  /* 時間格式：一律台北時間，不受手機時區影響 */
  const pad = (n) => String(n).padStart(2, "0");
  const local = (ms) => new Date(ms + TAIPEI);
  const time = (ms) => `${pad(local(ms).getUTCHours())}:${pad(local(ms).getUTCMinutes())}`;
  const date = (ms) => `${local(ms).getUTCMonth() + 1}/${local(ms).getUTCDate()} 週${WEEKDAYS[local(ms).getUTCDay()]}`;
  const endTime = (ms, dayEnd) => (ms === dayEnd ? "24:00" : time(ms));

  function duration(ms) {
    const total = Math.max(1, Math.ceil(ms / MIN));
    const h = Math.floor(total / 60);
    const m = total % 60;
    return [h && `${h} 小時`, m && `${m} 分鐘`].filter(Boolean).join(" ");
  }

  function setText(id, text) {
    if ($(id).textContent !== text) $(id).textContent = text;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  const UNKNOWN_COPY = {
    missing: "讀取資料失敗",
    invalid: "資料未通過驗證",
    stale: "資料已過期",
    gap: "來源沒有明確狀態"
  };

  function heroCopy(v, copy) {
    if (v.reason === "summary") return ["無法確認", copy.summary, "摘要推測，非精確時間，請至 Outlook 確認"];
    if (v.state !== "busy") {
      return ["無法確認", { ...UNKNOWN_COPY, ...copy }[v.reason], "請勿視為可使用，請至 Outlook 確認"];
    }
    const left = v.until === null ? "" : `還有約 ${duration(v.until - v.now)}`;
    const when = v.until === null ? "" : v.until < v.today.end ? time(v.until)
      : v.until === v.today.end ? "24:00" : `${date(v.until)} ${time(v.until)}`;
    return ["會議進行中", when ? `明細至 ${when} 結束` : "結束時間無法確認", left];
  }

  function renderHero(v, copy) {
    const [state, main, sub] = heroCopy(v, copy);
    $("hero").dataset.state = v.state;
    $("hero").dataset.reason = v.reason || "";
    setText("hero-state", state);
    setText("hero-main", main);
    setText("hero-sub", sub);
  }

  function renderUpdate(v) {
    const known = v.updatedAt !== null;
    const day = known && v.updatedAt < v.today.start ? `${date(v.updatedAt)} ` : "";
    const ago = v.ageMinutes >= 1 ? `（${duration(Math.floor(v.ageMinutes) * MIN)}前）` : "";
    $("updated").replaceChildren(
      el("span", "", known ? day + time(v.updatedAt) : "無法確認"), el("span", "", ago));
    $("updated").classList.toggle("late", !known || v.reason === "stale");
  }

  function slotKind(slot, now) {
    if (slot.state === "possible") return ["possible", "可能有預約"];
    if (slot.state !== "busy") return ["unknown", "無法確認"];
    if (slot.end <= now) return ["past", "已結束"];
    return slot.start <= now ? ["now", "進行中"] : ["upcoming", "已預約"];
  }

  function renderToday(v) {
    const { today } = v;
    $("today-notice").hidden = today.known;
    setText("today-notice", "目前無法確認今天的時段，這不代表會議室空閒。");

    // 已過去的只保留預約；進行中的空檔從現在起算。
    const rows = !today.known ? [] : today.slots.filter((s) => s.state === "busy" || s.end > v.now);
    $("today-list").replaceChildren(...rows.map((slot) => {
      const [kind, label] = slotKind(slot, v.now);
      const row = el("li");
      row.dataset.kind = kind;
      const fromNow = slot.state === "unknown" && slot.start <= v.now;
      const about = slot.state === "possible" ? "約 " : "";
      row.append(
        el("span", "", `${about}${fromNow ? "現在" : time(slot.start)} – ${endTime(slot.end, today.end)}`),
        el("span", "pill", label)
      );
      return row;
    }));
  }

  function renderBar(day) {
    const bar = el("div", "bar");
    bar.setAttribute("aria-hidden", "true");
    const from = day.start + BAR_START * HOUR;
    const span = (BAR_END - BAR_START) * HOUR;
    for (const s of day.slots) {
      const left = Math.max(0, (s.start - from) / span);
      const right = Math.min(1, (s.end - from) / span);
      if (s.state === "unknown" || right <= left) continue; // 底色斜線即為無法確認
      const block = el("i");
      block.dataset.state = s.state;
      block.style.left = `${left * 100}%`;
      block.style.width = `${(right - left) * 100}%`;
      bar.append(block);
    }
    return bar;
  }

  function dayTexts(day) {
    if (!day.known) return ["無法確認"];
    const text = (s) => {
      const range = s.start === day.start && s.end === day.end ? "整天" : `${time(s.start)}–${endTime(s.end, day.end)}`;
      return s.state === "busy" ? `${range} 已預約` : `約 ${range} 可能有預約`;
    };
    const known = day.slots.filter((s) => s.state !== "unknown");
    return [...known.map(text), ...(known.length < day.slots.length ? ["其餘無法確認"] : [])];
  }

  function renderWeek(v) {
    const none = v.days.every((d) => !d.known);
    $("week").hidden = none;
    setText("week-notice", none
      ? "目前無法確認未來七天的狀態，這不代表會議室空閒。"
      : "只列出收到的預約，可能有遺漏。斜線部分無法確認是否空閒。");

    $("week-list").replaceChildren(...v.days.map((day) => {
      const row = el("li");
      const text = el("div", "day-text");
      text.append(...dayTexts(day).map((t) => el("span", "", t)));
      row.append(el("span", "day-name", date(day.start)), renderBar(day), text);
      return row;
    }));
  }

  // copy: optional overrides for the "unknown" reasons
  function render(view, copy) {
    setText("clock-date", date(view.now));
    setText("clock-time", time(view.now));
    renderHero(view, copy);
    renderUpdate(view);
    renderToday(view);
    renderWeek(view);
  }

  window.RoomView = { render, time, date };
})();
