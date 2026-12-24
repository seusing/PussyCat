import { ArgumentError, AuthRequiredError, CliError, CommandExecutionError } from '@jackwener/opencli/errors';

// Google 趋势「探索」页(新版 https://trends.google.com/explore)。请求全由页面自己发:每个请求都带页面
// 生成的 reCAPTCHA 令牌,所以这里只抓页面收到的响应,不自己拼请求。三个接口都是 batchexecute,按 rpcids 区分。
// 页面不可见时图表不请求数据,命令用前台窗口(explore.js 的 defaultWindowMode)。

export const TIME_CHOICES = ['now 1-H', 'now 4-H', 'now 1-d', 'now 7-d', 'today 1-m', 'today 3-m', 'today 12-m', 'today 5-y', 'all'];
export const TIME_HELP = `Time range: ${TIME_CHOICES.join(', ')}, or two dates such as "2026-11-01 2026-11-30"`;
export const PROPERTY_CHOICES = ['web', 'youtube', 'news', 'images', 'froogle'];
export const MAX_KEYWORDS = 5;
export const DEFAULT_TIMEOUT_SECONDS = 90;
export const MAX_TIMEOUT_SECONDS = 120;
export const CAPTURE_PATTERN = '/_/TrendsUi/data/batchexecute';
export const HOME_URL = 'https://trends.google.com/trends/?hl=zh-CN';
export const RPC = { timeline: 'g4kJzf', regions: 'qrLOJd', related: 'fXqlme' };
/** 「暴增」:涨幅超出 Google 能给的上限 */
export const BREAKOUT = 5000;
const RELATED_LIMIT = 25;
const HOT_LIMIT = 50;
export const RESOURCE_BUFFER_SIZE = 1000;

export const PAGE_UNREACHABLE = '打不开 Google 趋势（trends.google.com）：检查网络或代理后重试';
export const NEEDS_VERIFICATION = 'Google 要求人机验证：在 Chrome 里打开 trends.google.com 完成验证后重试';
export const NEEDS_SIGN_IN = 'Google 趋势：要先在 Chrome 里登录 Google，登录后重试';
// 查得太频繁时,新版页面的走势、地区接口照样回 200,只是数据是空的 []
export const RATE_LIMITED = 'Google 趋势：查得太频繁，Google 暂时不给数据，隔一小时以上再试';
// 热词榜:最近 7 天以内的时间段,探索页只认「过去 7 天」
export const TIME_UNSUPPORTED = 'Google 趋势：这段时间没有热词榜，换成过去 7 天或更早的时间';
export const NO_DATA_FROM_PAGE = 'Google 趋势：页面没有给出数据，可能改版了，需要更新爪爪';
export const WINDOW_HIDDEN = 'Google 趋势：查询窗口一直被挡住，没取到数据。重试时点任务栏里的 Chrome，把它切到最前面';
// 命令在 stderr 上报的进度:查询窗口被挡住、又露出来了(「Google 趋势」页据此提示把窗口切到前面)
export const PROGRESS = { hidden: 'google-trends: window-hidden', visible: 'google-trends: window-visible' };
export const CAPTURE_UNSUPPORTED = 'Google 趋势：OpenCLI 浏览器扩展读不到网页数据，更新扩展后重试';

export function splitKeywords(text) {
    return [...new Set(String(text ?? '').split(/[,，、]/).map((word) => word.trim()).filter(Boolean))];
}

const isDay = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text);

/** 预设的时间范围,或「起始日 结束日」(Google 趋势的数据从 2004 年开始)。 */
export function isTime(time) {
    if (TIME_CHOICES.includes(time)) return true;
    const days = String(time).split(' ');
    return days.length === 2 && days.every(isDay) && days[0] <= days[1] && days[0] >= '2004-01-01';
}

/**
 * 关键词留空就是查热词:这段时间里搜得最多和涨得最快的词(探索页的「用户搜索的内容」)。
 * @returns {{ keywords: string[], geo: string, time: string, property: string }}
 */
export function normalizeQuery(kwargs = {}) {
    const keywords = splitKeywords(kwargs.keywords);
    if (keywords.length > MAX_KEYWORDS) throw new ArgumentError(`At most ${MAX_KEYWORDS} keywords, got ${keywords.length}`);
    const geo = String(kwargs.geo ?? '').trim().toUpperCase();
    if (geo && !/^[A-Z]{2}(?:-[A-Z0-9]{1,3})?$/.test(geo)) throw new ArgumentError(`geo must be a country code like US, got "${kwargs.geo}"`);
    const time = String(kwargs.time || 'today 5-y');
    if (!isTime(time)) throw new ArgumentError(`time must be one of: ${TIME_CHOICES.join(', ')}, or two dates such as "2026-11-01 2026-11-30"`);
    const property = String(kwargs.property || 'web');
    if (!PROPERTY_CHOICES.includes(property)) throw new ArgumentError(`property must be one of: ${PROPERTY_CHOICES.join(', ')}`);
    return { keywords, geo, time, property };
}

export function exploreUrl({ keywords, geo, time, property }) {
    const params = [`date=${encodeURIComponent(time)}`];
    if (keywords.length) params.unshift(`q=${keywords.map(encodeURIComponent).join(',')}`);
    if (geo) params.push(`geo=${geo}`);
    if (property !== 'web') params.push(`gprop=${property}`);
    params.push('hl=zh-CN');
    return `https://trends.google.com/explore?${params.join('&')}`;
}

export function clampTimeout(value) {
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_TIMEOUT_SECONDS;
    return Math.min(Math.round(seconds), MAX_TIMEOUT_SECONDS);
}

/** batchexecute 响应里某个 rpcid 的各段数据(已解开内层 JSON)。 */
export function rpcPayloads(body, rpcid) {
    const payloads = [];
    for (const line of String(body ?? '').split('\n')) {
        if (!line.startsWith('[')) continue;
        let rows;
        try {
            rows = JSON.parse(line);
        }
        catch {
            continue;
        }
        if (!Array.isArray(rows)) continue;
        for (const row of rows) {
            if (!Array.isArray(row) || row[0] !== 'wrb.fr' || row[1] !== rpcid || typeof row[2] !== 'string') continue;
            try {
                payloads.push(JSON.parse(row[2]));
            }
            catch {
                // 这一段坏了就跳过,别的段照用
            }
        }
    }
    return payloads;
}

function entryBody(entry) {
    const body = entry?.responsePreview ?? entry?.responseBody ?? entry?.body;
    if (typeof body !== 'string') return '';
    return body.startsWith('base64:') ? Buffer.from(body.slice(7), 'base64').toString('utf8') : body;
}

function entryRpcid(entry) {
    try {
        return new URL(String(entry?.url ?? '')).searchParams.get('rpcids') ?? '';
    }
    catch {
        return '';
    }
}

/** 抓到的条目按 rpcid 分好,依先后顺序。 */
export function payloadsByRpc(entries) {
    const byRpc = { [RPC.timeline]: [], [RPC.regions]: [], [RPC.related]: [] };
    for (const entry of Array.isArray(entries) ? entries : []) {
        const rpcid = entryRpcid(entry);
        if (!byRpc[rpcid]) continue;
        byRpc[rpcid].push(...rpcPayloads(entryBody(entry), rpcid));
    }
    return byRpc;
}

const sameWord = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// 走势的点:[平滑值, 0–100 的整数值, [[起], [止]], 是否在时间范围边上, 完成度]。完成度 < 1 是还没统计完的点。
function validPoint(point) {
    return Array.isArray(point) && Number.isFinite(point[1]) && Number.isFinite(point[2]?.[0]?.[0]) && Number.isFinite(point[2]?.[1]?.[0]);
}

const lastEnd = (points) => points[points.length - 1][2][1][0];

/**
 * 每个词取结束得最晚的那条(页面另取的「与上一时期比」也在这里,结束得早),按起点合成一条时间线。
 * @returns {{ time: number, end: number, values: number[], partial?: true }[]}
 */
export function timelineFrom(payloads, keywords) {
    const best = keywords.map(() => null);
    for (const payload of payloads) {
        for (const series of Array.isArray(payload?.[0]) ? payload[0] : []) {
            if (!Array.isArray(series) || !Array.isArray(series[4])) continue;
            const index = keywords.findIndex((keyword) => sameWord(keyword, series[0]));
            const points = series[4].filter(validPoint);
            if (index < 0 || points.length === 0) continue;
            const current = best[index];
            if (!current || lastEnd(points) > lastEnd(current) || (lastEnd(points) === lastEnd(current) && points.length >= current.length)) {
                best[index] = points;
            }
        }
    }
    const byStart = new Map();
    best.forEach((points, index) => {
        for (const point of points ?? []) {
            const time = point[2][0][0];
            const row = byStart.get(time) ?? { time, end: point[2][1][0], values: keywords.map(() => 0) };
            row.values[index] = Math.round(point[1]);
            row.end = Math.max(row.end, point[2][1][0]);
            if (Number.isFinite(point[4]) && point[4] < 1) row.partial = true;
            byStart.set(time, row);
        }
    });
    return [...byStart.values()].sort((a, b) => a.time - b.time);
}

/**
 * 只查一个词:各地区的热度。比较多个词:各地区里各词所占的比例(页面的第二组数据)。
 * @returns {{ code: string, name: string, values: number[] }[]}
 */
export function regionsFrom(payloads, keywords) {
    const payload = payloads[payloads.length - 1];
    if (!Array.isArray(payload)) return [];
    if (keywords.length > 1) {
        return (Array.isArray(payload[1]) ? payload[1] : [])
            .filter((row) => Array.isArray(row) && typeof row[0] === 'string' && Array.isArray(row[2]))
            .map(([code, name, shares]) => ({
                code,
                name: String(name ?? code),
                values: keywords.map((keyword) => {
                    const share = shares.find((item) => Array.isArray(item) && sameWord(item[0], keyword));
                    return Number.isFinite(share?.[1]) ? share[1] : 0;
                }),
            }));
    }
    const own = (Array.isArray(payload[0]) ? payload[0] : []).find((item) => Array.isArray(item) && sameWord(item[0], keywords[0]));
    return (Array.isArray(own?.[1]) ? own[1] : [])
        .filter((row) => Array.isArray(row) && typeof row[0] === 'string' && Number.isFinite(row[2]))
        .map(([code, name, value]) => ({ code, name: String(name ?? code), values: [value] }));
}

/**
 * Google 给的查询词按词切开、用空格隔着(「露营 地」「踊る 大 捜査 線」);两个汉字或假名之间的空格去掉,
 * 拉丁字母的词之间照留。
 */
export function joinQueryWords(text) {
    return String(text ?? '').trim()
        .replace(/(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー])\s+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー])/gu, '');
}

function relatedItems(rows, valueAt, changeAt, limit = RELATED_LIMIT) {
    return (Array.isArray(rows) ? rows : [])
        .filter((row) => Array.isArray(row) && typeof row[0] === 'string' && Number.isFinite(row[valueAt]))
        .slice(0, limit)
        .map((row) => ({
            query: joinQueryWords(row[0]),
            value: row[valueAt],
            change: Number.isFinite(row[changeAt]) ? row[changeAt] : 0,
        }));
}

/**
 * 每个词的相关搜索:上升的条目是 [查询, 涨幅%, 热度],热门的条目是 [查询, 热度, 涨幅%]。同一个词取最后一次。
 * @returns {{ keyword: string, top: { query: string, value: number, change: number }[], rising: { query: string, value: number, change: number }[] }[]}
 */
export function relatedFrom(payloads, keywords) {
    const byKeyword = new Map();
    for (const payload of payloads) {
        for (const item of Array.isArray(payload?.[0]) ? payload[0] : []) {
            if (!Array.isArray(item)) continue;
            const keyword = keywords.find((word) => sameWord(word, item[0]));
            if (!keyword) continue;
            byKeyword.set(keyword, {
                keyword,
                rising: relatedItems(item[1], 2, 1),
                top: relatedItems(item[2], 1, 2),
            });
        }
    }
    return keywords.filter((keyword) => byKeyword.has(keyword)).map((keyword) => byKeyword.get(keyword));
}

/**
 * 没有关键词时,同一个接口给出整个地区的热词(关键词是空字符串),各 50 条。
 * 「2004 年至今」没有可比的上一段时间,上升一栏的涨幅都是 0,不算上升。
 * @returns {{ keyword: string, top: { query: string, value: number, change: number }[], rising: { query: string, value: number, change: number }[] } | null}
 */
export function hotWordsFrom(payloads) {
    const item = payloads.flatMap((payload) => (Array.isArray(payload?.[0]) ? payload[0] : [])).filter((row) => row?.[0] === '').pop();
    if (!item) return null;
    const rising = relatedItems(item[1], 2, 1, HOT_LIMIT).filter((row) => row.change > 0);
    const top = relatedItems(item[2], 1, 2, HOT_LIMIT);
    return rising.length || top.length ? { keyword: '', top, rising } : null;
}

/** 接口回来了,但每一次都是空的 []:Google 暂时不给数据。 */
export function withheld(entries, rpcid) {
    const payloads = payloadsByRpc(entries)[rpcid];
    return payloads.length > 0 && payloads.every((payload) => Array.isArray(payload) && payload.length === 0);
}

/** 抓到的条目拼成一行结果;走势一个点都没有时返回 null。热词只有 related 里的一组,没有走势和地区。 */
export function trendsRow(query, entries) {
    const byRpc = payloadsByRpc(entries);
    const head = { keywords: query.keywords, geo: query.geo, time: query.time, property: query.property, url: exploreUrl(query) };
    if (query.keywords.length === 0) {
        const words = hotWordsFrom(byRpc[RPC.related]);
        return words && { ...head, timeline: [], regions: [], related: [words] };
    }
    const timeline = timelineFrom(byRpc[RPC.timeline], query.keywords);
    if (timeline.length === 0) return null;
    return {
        ...head,
        timeline,
        regions: regionsFrom(byRpc[RPC.regions], query.keywords),
        related: relatedFrom(byRpc[RPC.related], query.keywords),
    };
}

// 页面状态:地址、是否可见、页面已经收到的 batchexecute(按 rpcids,来自 Resource Timing,不动抓包缓冲)。
export const PAGE_STATE_JS = `(() => {
  // Resource Timing 默认只记 250 条,比较两个词就记到 240 条;记满之后回来的请求就数不到了
  if (performance.setResourceTimingBufferSize) performance.setResourceTimingBufferSize(${RESOURCE_BUFFER_SIZE});
  const calls = performance.getEntriesByType('resource')
    .filter((entry) => entry.name.includes(${JSON.stringify(CAPTURE_PATTERN)}))
    .map((entry) => {
      let rpcid = '';
      try { rpcid = new URL(entry.name).searchParams.get('rpcids') || ''; } catch {}
      return { rpcid, status: entry.responseStatus || 0 };
    });
  const text = document.body ? document.body.innerText.slice(0, 400) : '';
  return {
    href: location.href,
    hidden: document.visibilityState === 'hidden',
    calls,
    tooMany: /\\b429\\b|Too Many Requests/i.test(document.title + ' ' + text),
    // 没登录 Google 时探索页只有「登录即可试用新版"探索"页面」,不请求数据
    signIn: /登录即可试用/.test(text),
    timeUnsupported: /不支持所选时间段/.test(document.body ? document.body.innerText : ''),
  };
})()`;

// 相关搜索在页面底部,滚到那里才请求。先找标题,找不到就把各个滚动区滚到底(和用户往下翻一样)。
export const REVEAL_RELATED_JS = `(() => {
  const heading = [...document.querySelectorAll('h2, h3')]
    .find((el) => /关联的搜索|用户搜索的内容|热门搜索/.test(el.textContent || ''));
  if (heading) { heading.scrollIntoView({ block: 'center' }); return 'heading'; }
  for (const el of document.querySelectorAll('*')) {
    const style = getComputedStyle(el);
    if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 40) el.scrollTop = el.scrollHeight;
  }
  window.scrollTo(0, document.body.scrollHeight);
  return 'scrolled';
})()`;

/** 比较多个词时,相关搜索那块里点某个词,页面才请求它的相关搜索。 */
export function selectRelatedJs(keyword) {
    return `(() => {
  const want = ${JSON.stringify(String(keyword).trim().toLowerCase())};
  const heading = [...document.querySelectorAll('h2')].find((el) => /关联的搜索|用户搜索的内容/.test(el.textContent || ''));
  let root = heading;
  while (root && root.parentElement && !root.querySelector('h3')) root = root.parentElement;
  const scope = root || document;
  const label = (el) => (el.textContent || '').replace(/\\bcheck\\b/g, '').trim().toLowerCase();
  const target = [...scope.querySelectorAll('[role="option"], [role="radio"], [role="tab"], [role="button"], button')]
    .find((el) => label(el) === want);
  if (!target) return false;
  target.scrollIntoView({ block: 'center' });
  target.click();
  return true;
})()`;
}

export function pageFailure(state) {
    const href = String(state?.href ?? '');
    if (href.startsWith('chrome-error:')) return new CommandExecutionError(PAGE_UNREACHABLE);
    if (/^https?:\/\/[^/]*google\.[^/]+\/sorry\//.test(href)) return new CliError('SECURITY_BLOCK', NEEDS_VERIFICATION);
    if (state?.signIn) return new AuthRequiredError('trends.google.com', NEEDS_SIGN_IN);
    return null;
}

export function isRateLimited(state) {
    return !!state?.tooMany || (Array.isArray(state?.calls) && state.calls.some((call) => call?.status === 429));
}

export function callCount(state, rpcid) {
    return (Array.isArray(state?.calls) ? state.calls : []).filter((call) => call?.rpcid === rpcid && call.status !== 429).length;
}
