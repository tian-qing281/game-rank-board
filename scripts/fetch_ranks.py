#!/usr/bin/env python3
"""小游戏榜单极简采集脚本（requests + lxml XPath，数据源：游戏研究所 pro）。"""

import argparse
import json
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode

import requests
from lxml import html as lxml_html
sys.stdout.reconfigure(encoding="utf-8")

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
BASE_URL = "https://ai.xianjianwendao.com/kb/rank"
TZ_CN = timezone(timedelta(hours=8))
HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"}
BOARDS = [
    {"id": "wx_bestseller", "name": "微信小游戏 · 畅销榜", "platform": "wx_minigame", "platform_label": "微信小游戏", "rank_type": "bestseller", "rank_type_label": "畅销榜"},
    {"id": "wx_popularity", "name": "微信小游戏 · 人气榜", "platform": "wx_minigame", "platform_label": "微信小游戏", "rank_type": "popularity", "rank_type_label": "人气榜"},
    {"id": "dy_bestseller", "name": "抖音小游戏 · 畅销榜", "platform": "dy_minigame", "platform_label": "抖音小游戏", "rank_type": "bestseller", "rank_type_label": "畅销榜"},
    {"id": "dy_popularity", "name": "抖音小游戏 · 热门榜", "platform": "dy_minigame", "platform_label": "抖音小游戏", "rank_type": "popularity", "rank_type_label": "热门榜"},
]

def _clean(text):
    return re.sub(r"\s+", " ", str(text or "")).strip()

def _rank_index(items):
    by_id, by_name = {}, {}
    for x in items:
        if x["app_id"]:
            by_id.setdefault(x["app_id"], x["rank"])
        by_name.setdefault(x["name"], x["rank"])
    return by_id, by_name

def parse_html(html_text):
    """用 lxml XPath 解析榜单页，完成空白规整、按排名排序与去重。"""
    tree = lxml_html.fromstring(html_text)
    raw = []
    for row in tree.xpath('//a[contains(concat(" ", normalize-space(@class), " "), " kb-rankg-row ")]'):
        rk_txt = _clean(row.xpath('string(.//*[contains(@class, "kb-rankg-rank")])'))
        name = _clean(row.xpath('string(.//*[contains(@class, "kb-rankg-title")])'))
        if not rk_txt.isdigit() or not name:
            continue
        m_id = re.search(r"/kb/rank/app/([^/?#]+)", row.get("href") or "")
        category = _clean(row.xpath('string(.//*[contains(@class, "rank-genre")]/@data-genre)'))
        if not category:
            category = _clean(row.xpath('string(.//*[contains(@class, "rank-genre")])').split("·")[0])
        raw.append({"rank": int(rk_txt), "app_id": m_id.group(1).strip() if m_id else "", "name": name, "category": category, "publisher": _clean(row.xpath('string(.//*[contains(@class, "rank-pub")])')), "icon": _clean(row.xpath('string(.//img[contains(@class, "kb-rankg-icon")]/@src)'))})
    items, seen_rk, seen_key = [], set(), set()
    for x in sorted(raw, key=lambda r: r["rank"]):
        key = f"id:{x['app_id']}" if x["app_id"] else f"name:{x['name']}"
        if x["rank"] not in seen_rk and key not in seen_key:
            seen_rk.add(x["rank"])
            seen_key.add(key)
            items.append(x)
    return items

def fetch_gravity_fallback(session, board, date_str):
    """主源被云端 IP 限流(429)时的当日公开 JSON 兜底（严格校验日期一致）。"""
    plat_map = {"wx_minigame": "wechat", "dy_minigame": "douyin"}
    url = f"https://rank.gravity-engine.com/rank-data/{plat_map[board['platform']]}/day/"
    resp = session.get(url, timeout=20)
    resp.raise_for_status()
    for rk in resp.json().get("ranks", []):
        if rk.get("type") != board["rank_type"]:
            continue
        lst = rk.get("data", {}).get("list", [])
        if not lst or lst[0].get("stat_datetime") != date_str:
            raise ValueError(f"引力引擎日期不匹配: 期望 {date_str}，实际 {lst[0].get('stat_datetime') if lst else 'empty'}")
        items = []
        for x in lst:
            info = x.get("app_info") or {}
            name = _clean(info.get("app_name"))
            if not name or not x.get("ranking"):
                continue
            items.append({
                "rank": int(x["ranking"]),
                "app_id": str(x.get("app_id") or "").strip(),
                "name": name,
                "category": _clean(info.get("game_type_main_name")),
                "publisher": _clean(info.get("publisher_name")),
                "icon": _clean(info.get("icon_url")),
            })
        items.sort(key=lambda r: r["rank"])
        return items, url
    raise ValueError(f"引力引擎未找到榜单: {board['id']}")

def fetch_day(session, board, date_str, force=False):
    """抓取单榜单日全量数据；本地已有非空缓存时默认跳过请求，主源失败时降级引力引擎。"""
    cache_path = DATA_DIR / "raw" / board["id"] / f"{date_str}.json"
    if cache_path.exists() and not force:
        cached = json.loads(cache_path.read_text(encoding="utf-8")).get("items", [])
        if cached:
            return cached, True
    params = {"platform": board["platform"], "rank_type": board["rank_type"], "period": "day", "date": date_str}
    full_url, last_err = f"{BASE_URL}?{urlencode(params)}", None
    items, used_url = None, full_url
    for attempt in range(1, 4):
        time.sleep(1.5)  # 仅真实请求前限流，防 429
        try:
            resp = session.get(BASE_URL, params=params, timeout=20)
            if resp.status_code == 429:
                last_err = "HTTP 429"
                time.sleep(4 * attempt)
                continue
            resp.raise_for_status()
            parsed = parse_html(resp.text)
            if not parsed:
                raise ValueError(f"未解析到榜单条目: {full_url}")
            items = parsed
            break
        except Exception as exc:
            last_err = exc
            time.sleep(2 * attempt)
    if not items:
        try:
            items, used_url = fetch_gravity_fallback(session, board, date_str)
            print(f"[降级引力] {board['id']:14s} {date_str} (主源失败: {last_err})")
        except Exception as fb_exc:
            raise RuntimeError(f"主源与兜底源均抓取失败: {board['id']} {date_str} -> 主源={last_err} | 兜底={fb_exc}")
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"board_id": board["id"], "platform": board["platform"], "rank_type": board["rank_type"], "date": date_str, "fetched_at": datetime.now(TZ_CN).replace(microsecond=0).isoformat(), "source_url": used_url, "total_count": len(items), "items": items}
    cache_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return items, False

def calc_changes(curr_items, prev_items):
    """用前一日全量原始榜（Top 100+）比对当日榜单，计算精确名次变化。"""
    prev_by_id, prev_by_name = _rank_index(prev_items) if prev_items is not None else ({}, {})
    results = []
    for x in curr_items:
        if prev_items is None:
            prev_rank, delta, status = None, None, "baseline"
        else:
            prev_rank = prev_by_id.get(x["app_id"]) or prev_by_name.get(x["name"])
            if prev_rank is None:
                delta, status = None, "new"
            else:
                delta = prev_rank - x["rank"]  # 正数上升、负数下降、0 持平
                if delta > 0:
                    status = "up"
                elif delta < 0:
                    status = "down"
                else:
                    status = "same"
        results.append({**x, "prev_rank": prev_rank, "delta": delta, "status": status})
    return results

def build_rankings(top_n=20, window_days=7):
    """读取 data/raw/ 历史缓存，输出前端标准 data/rankings.json 结构。"""
    all_raw, date_sets = {}, []
    for b in BOARDS:
        board_days = {}
        for fp in sorted((DATA_DIR / "raw" / b["id"]).glob("*.json")):
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", fp.stem):
                items = json.loads(fp.read_text(encoding="utf-8")).get("items", [])
                if items:
                    board_days[fp.stem] = items
        all_raw[b["id"]] = board_days
        date_sets.append(set(board_days))
    common = sorted(set.intersection(*date_sets))
    if not common:
        raise RuntimeError("data/raw/ 中无 4 榜共有的历史缓存")
    display_dates = common[-window_days:] if len(common) > window_days else common[1:]
    baseline_date = common[common.index(display_dates[0]) - 1] if common.index(display_dates[0]) > 0 else None
    data_map, history_map = {}, {}
    for b in BOARDS:
        bid, board_raw = b["id"], all_raw[b["id"]]
        data_map[bid], featured, day_idx = {}, {}, {}
        for dt in display_dates:
            prev_dt = (datetime.strptime(dt, "%Y-%m-%d") - timedelta(days=1)).strftime("%Y-%m-%d")
            top_items = calc_changes(board_raw[dt], board_raw.get(prev_dt))[:top_n]
            data_map[bid][dt] = top_items
            day_idx[dt] = _rank_index(board_raw[dt])
            for x in top_items:
                featured[x["app_id"] or x["name"]] = {"app_id": x["app_id"], "name": x["name"], "category": x["category"], "publisher": x["publisher"], "icon": x["icon"]}
        history_map[bid] = {}
        for gkey, meta in featured.items():
            ranks = []
            for dt in display_dates:
                rk = day_idx[dt][0].get(meta["app_id"]) or day_idx[dt][1].get(meta["name"])
                ranks.append(rk)
            history_map[bid][gkey] = {**meta, "ranks": ranks}
    return {"generated_at": datetime.now(TZ_CN).replace(microsecond=0).isoformat(), "source_name": "游戏研究所pro", "source_url": BASE_URL, "baseline_date": baseline_date, "dates": display_dates, "top_n": top_n, "boards": BOARDS, "data": data_map, "history": history_map}

def main():
    p = argparse.ArgumentParser(description="抓取小游戏榜单并生成 rankings.json")
    p.add_argument("--date", help="指定日期 YYYY-MM-DD（默认抓今天）")
    p.add_argument("--force", action="store_true", help="强制刷新缓存")
    p.add_argument("--rebuild", action="store_true", help="仅用本地缓存重建")
    args = p.parse_args()
    if not args.rebuild:
        target_date = args.date or datetime.now(TZ_CN).strftime("%Y-%m-%d")
        datetime.strptime(target_date, "%Y-%m-%d")
        session = requests.Session()
        session.trust_env = False  # 规避 Windows 注册表代理导致的 SSL EOF
        session.headers.update(HEADERS)
        for b in BOARDS:
            items, cached = fetch_day(session, b, target_date, args.force)
            print(f"[{'缓存' if cached else '抓取'}] {b['id']:14s} {target_date} | {len(items):3d} 条")
    output = build_rankings()
    json_text = json.dumps(output, ensure_ascii=False, indent=2)
    (DATA_DIR / "rankings.json").write_text(json_text, encoding="utf-8")
    (DATA_DIR / "rankings.js").write_text(f"window.RANKINGS_DATA = {json_text};\n", encoding="utf-8")
    print(f"已生成 rankings.json 与 rankings.js (baseline={output['baseline_date']}, dates={output['dates'][0]}..{output['dates'][-1]})")

if __name__ == "__main__":
    main()
