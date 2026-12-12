"use strict";

const COLORS = ["#2563eb", "#0891b2", "#7c3aed", "#db2777", "#ea580c", "#059669", "#4f46e5", "#d97706"];
const $ = (id) => document.getElementById(id);
const state = { data: null, boardId: "", date: "", keyword: "", status: "all", sortBy: "rank" };

function esc(str) {
  return String(str || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function iconHtml(name, url) {
  if (url) return `<img class="game-icon" src="${esc(url)}" alt="${esc(name)}" loading="lazy" referrerpolicy="no-referrer" data-name="${esc(name)}" />`;
  const s = String(name || "?");
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) % COLORS.length;
  return `<span class="game-avatar" style="background:${COLORS[Math.abs(h)]}">${esc((s.trim()[0] || "?").toUpperCase())}</span>`;
}

function changeHtml(x) {
  const meta = {
    up: ["badge-up", `▲ +${x.delta}`, `前日 #${x.prev_rank}`],
    down: ["badge-down", `▼ ${x.delta}`, `前日 #${x.prev_rank}`],
    same: ["badge-same", "— 持平", x.prev_rank ? `前日 #${x.prev_rank}` : "无基准"],
    new: ["badge-new", "NEW 新进榜", "前日未入全量榜"],
  }[x.status] || ["badge-same", "— 持平", "无基准"];
  return `<div class="row gap-xs"><span class="badge ${meta[0]}">${meta[1]}</span><span class="muted">${meta[2]}</span></div>`;
}

async function loadData() {
  // file:// 双击离线打开时直接读 rankings.js，避免控制台出现红色 CORS 报错
  if (location.protocol === "file:" && window.RANKINGS_DATA) return window.RANKINGS_DATA;
  try {
    const resp = await fetch("./data/rankings.json", { cache: "no-store" });
    if (resp.ok) return await resp.json();
  } catch (_err) {}
  if (window.RANKINGS_DATA) return window.RANKINGS_DATA;
  throw new Error("无法加载榜单数据，请确认 data/rankings.json 或 data/rankings.js 存在。");
}

const currentList = () => (state.data.data[state.boardId] || {})[state.date] || [];

function renderTable(list) {
  const sortTh = $("sortDeltaTh");
  sortTh.classList.toggle("is-active", state.sortBy === "delta");
  sortTh.textContent = state.sortBy === "delta" ? "较前日变化 ↓" : "较前日变化 ⇅";

  const kw = state.keyword.trim().toLowerCase();
  const rows = list.filter((x) => (state.status === "all" || x.status === state.status)
    && (!kw || (x.name || "").toLowerCase().includes(kw) || (x.publisher || "").toLowerCase().includes(kw)));
  if (state.sortBy === "delta") {
    rows.sort((a, b) => {
      const da = typeof a.delta === "number" ? a.delta : -Infinity;
      const db = typeof b.delta === "number" ? b.delta : -Infinity;
      return db !== da ? db - da : a.rank - b.rank;
    });
  }
  $("resultCount").textContent = `共 ${rows.length} / ${list.length} 款`;
  $("tableWrap").hidden = rows.length === 0;
  $("stateMessage").hidden = rows.length > 0;
  if (!rows.length) {
    $("stateMessage").className = "state-msg";
    $("stateMessage").textContent = "当前筛选条件下没有匹配的游戏，试试清空搜索词或切换状态。";
    return;
  }
  $("rankTbody").innerHTML = rows.map((x) => {
    const topCls = x.rank <= 3 ? ` top-${x.rank}` : "";
    const cat = x.category ? `<span class="cat-tag">${esc(x.category)}</span>` : `<span class="muted">—</span>`;
    return `<tr data-game-key="${esc(x.app_id || x.name)}">`
      + `<td class="w-rank"><span class="rank-badge${topCls}">${x.rank}</span></td>`
      + `<td><div class="game-cell">${iconHtml(x.name, x.icon)}<div class="ellipsis"><div class="game-name ellipsis">${esc(x.name)}</div><div class="muted ellipsis">${x.publisher ? esc(x.publisher) : "—"}</div></div></div></td>`
      + `<td class="w-cat">${cat}</td><td class="w-chg">${changeHtml(x)}</td><td class="w-trend"><span class="trend-link">查看走势 ›</span></td></tr>`;
  }).join("");
}

function render() {
  const d = state.data;
  const list = currentList();
  const m = String(d.generated_at || "").match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/);
  $("metaDate").textContent = `数据日期：${state.date}`;
  $("metaUpdated").textContent = m ? `${m[1]} ${m[2]}` : (d.generated_at || "--");
  $("metaSource").textContent = d.source_name || "游戏研究所pro";
  if (d.source_url) $("metaSource").href = d.source_url;
  $("metaBaseline").textContent = d.baseline_date ? `基准日：${d.baseline_date}` : "基准日：--";

  $("boardTabs").innerHTML = d.boards.map((b) => `<button type="button" class="tab${b.id === state.boardId ? " active" : ""}" data-board="${esc(b.id)}">${esc(b.name)}</button>`).join("");
  const idx = d.dates.indexOf(state.date);
  $("prevDateBtn").disabled = idx <= 0;
  $("nextDateBtn").disabled = idx < 0 || idx >= d.dates.length - 1;
  $("dateButtons").innerHTML = d.dates.map((dt) => `<button type="button" class="btn${dt === state.date ? " active" : ""}" data-date="${esc(dt)}">${esc(dt.slice(5))}</button>`).join("");

  const top1 = list[0];
  let riser = null;
  let newCount = 0;
  for (const x of list) {
    if (x.status === "new") newCount += 1;
    if (typeof x.delta === "number" && x.delta > 0 && (!riser || x.delta > riser.delta)) riser = x;
  }
  const topSub = top1 ? [top1.category, top1.publisher || "发行商未知"].filter(Boolean).join(" · ") : "暂无数据";
  const riserCard = riser
    ? `<article id="riserCard" class="panel card is-clickable" data-game-key="${esc(riser.app_id || riser.name)}"><div class="label">当日最大涨幅黑马</div><div class="stat-val up ellipsis">${esc(riser.name)} (+${riser.delta})</div><div class="muted ellipsis">由前日 #${riser.prev_rank} 飙升至 #${riser.rank} · 点击看走势</div></article>`
    : `<article id="riserCard" class="panel card"><div class="label">当日最大涨幅黑马</div><div class="stat-val up ellipsis">暂无上升</div><div class="muted ellipsis">当日 Top 20 无名次上升游戏</div></article>`;
  $("summaryCards").innerHTML = `<article class="panel card"><div class="label">当日榜首</div><div class="stat-val ellipsis">${top1 ? esc(top1.name) : "--"}</div><div class="muted ellipsis">${esc(topSub)}</div></article>${riserCard}<article class="panel card"><div class="label">当日新进榜</div><div class="stat-val is-new">${newCount} 款</div><div class="muted">较前日全量榜新晋 Top 20</div></article>`;
  renderTable(list);
}

function openTrend(gameKey) {
  const entry = ((state.data.history || {})[state.boardId] || {})[gameKey];
  if (!entry) return;
  const dates = state.data.dates;
  const ranks = entry.ranks || [];
  const board = state.data.boards.find((b) => b.id === state.boardId);
  $("modalAvatar").innerHTML = iconHtml(entry.name, entry.icon);
  $("modalTitle").textContent = entry.name;
  $("modalSubtitle").textContent = [board && board.name, entry.category, entry.publisher].filter(Boolean).join(" · ") || "近 7 日排名轨迹";

  const w = 600, h = 215, padL = 42, padR = 28, padT = 24, padB = 32;
  const maxR = Math.ceil(Math.max(20, ...ranks.filter((r) => typeof r === "number")) / 5) * 5;
  const xOf = (i) => Math.round(padL + (dates.length > 1 ? ((w - padL - padR) / (dates.length - 1)) * i : 0));
  const yOf = (r) => Math.round(padT + ((r - 1) / Math.max(1, maxR - 1)) * (h - padT - padB));
  const grid = [1, Math.round((1 + maxR) / 2), maxR].map((r) => `<line x1="${padL}" y1="${yOf(r)}" x2="${w - padR}" y2="${yOf(r)}" stroke="#e2e8f0" stroke-dasharray="4 4" /><text x="${padL - 8}" y="${yOf(r) + 4}" text-anchor="end" font-size="11" fill="#64748b">#${r}</text>`).join("");

  const segs = [], pts = [], labels = [];
  let seg = [];
  for (let i = 0; i < dates.length; i += 1) {
    const x = xOf(i), r = ranks[i], cur = dates[i] === state.date;
    labels.push(`<text x="${x}" y="${h - 9}" text-anchor="middle" font-size="11" fill="${cur ? "#2563eb" : "#64748b"}" font-weight="${cur ? "700" : "400"}">${esc(dates[i].slice(5))}</text>`);
    if (typeof r === "number") {
      const y = yOf(r);
      seg.push(`${x},${y}`);
      pts.push(`<circle cx="${x}" cy="${y}" r="${cur ? 5.5 : 4}" fill="${cur ? "#dc2626" : "#2563eb"}" stroke="#fff" stroke-width="2" /><text x="${x}" y="${y - 9}" text-anchor="middle" font-size="11" font-weight="600" fill="#0f172a">#${r}</text>`);
    } else if (seg.length) {
      segs.push(seg);
      seg = [];
    }
  }
  if (seg.length) segs.push(seg);
  const lines = segs.filter((s) => s.length >= 2).map((s) => `<polyline fill="none" stroke="#2563eb" stroke-width="2.5" stroke-linejoin="round" points="${s.join(" ")}" />`).join("");

  $("trendChartBox").innerHTML = `<svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img">${grid}${lines}${pts.join("")}${labels.join("")}</svg>`;
  $("trendDayStrip").innerHTML = dates.map((dt, i) => `<div class="day-chip${dt === state.date ? " is-active" : ""}"><div class="muted">${esc(dt.slice(5))}</div>${typeof ranks[i] === "number" ? `<div class="day-rank">#${ranks[i]}</div>` : `<div class="day-rank is-out">榜外</div>`}</div>`).join("");
  $("trendModal").hidden = false;
}

function bindEvents() {
  document.addEventListener("error", (e) => {
    if (e.target && e.target.tagName === "IMG" && e.target.classList.contains("game-icon")) e.target.outerHTML = iconHtml(e.target.dataset.name || e.target.alt, "");
  }, true);
  $("searchInput").oninput = (e) => { state.keyword = e.target.value; renderTable(currentList()); };
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("trendModal").hidden = true; });
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-close],[data-board],[data-date],[data-shift],[data-status],[data-sort],[data-game-key]");
    if (!el) return;
    if (el.dataset.close) {
      $("trendModal").hidden = true;
    } else if (el.dataset.board && el.dataset.board !== state.boardId) {
      state.boardId = el.dataset.board;
      render();
    } else if (el.dataset.date && el.dataset.date !== state.date) {
      state.date = el.dataset.date;
      render();
    } else if (el.dataset.shift) {
      const idx = state.data.dates.indexOf(state.date) + Number(el.dataset.shift);
      if (idx >= 0 && idx < state.data.dates.length) { state.date = state.data.dates[idx]; render(); }
    } else if (el.dataset.status) {
      state.status = el.dataset.status;
      $("statusFilters").querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c === el));
      renderTable(currentList());
    } else if (el.dataset.sort) {
      state.sortBy = state.sortBy === "delta" ? "rank" : "delta";
      renderTable(currentList());
    } else if (el.dataset.gameKey) {
      openTrend(el.dataset.gameKey);
    }
  });
}

(async () => {
  bindEvents();
  try {
    const data = await loadData();
    if (!data.boards || !data.boards.length || !data.dates || !data.dates.length) throw new Error("榜单数据为空。");
    state.data = data;
    state.boardId = data.boards[0].id;
    state.date = data.dates[data.dates.length - 1];
    render();
  } catch (err) {
    $("tableWrap").hidden = true;
    $("stateMessage").hidden = false;
    $("stateMessage").className = "state-msg is-error";
    $("stateMessage").textContent = err.message || "数据加载失败";
  }
})();
