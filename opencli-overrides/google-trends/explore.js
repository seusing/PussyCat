import { cli, Strategy } from '@jackwener/opencli/registry';
import { CommandExecutionError } from '@jackwener/opencli/errors';
import {
    CAPTURE_PATTERN, CAPTURE_UNSUPPORTED, DEFAULT_TIMEOUT_SECONDS, HOME_URL, MAX_TIMEOUT_SECONDS, NO_DATA_FROM_PAGE, PAGE_STATE_JS,
    PROGRESS, PROPERTY_CHOICES, RATE_LIMITED, REVEAL_RELATED_JS, RPC, TIME_HELP, TIME_UNSUPPORTED, WINDOW_HIDDEN,
    callCount, clampTimeout, exploreUrl, isRateLimited, normalizeQuery, pageFailure, selectRelatedJs, trendsRow, withheld,
} from './trends-helpers.js';

// 爪爪原生的 Google 趋势查询:在前台窗口里打开探索页,等页面自己取完走势、地区和相关搜索,再一次读出抓到的响应。
// 不给关键词就是查热词:探索页只有「用户搜索的内容」一块,没有走势和地区。
export * from './trends-helpers.js';

const POLL_MS = 1000;
// 滚到相关搜索(或点了某个词)之后,最多等它这么久;搜得太少的词页面可能不请求。实测请求要 4 秒左右
const RELATED_WAIT_MS = 12000;
// 窗口被挡住或最小化时等用户把它切到前面:Windows 不让后台的 Chrome 自己抢到最前面
const HIDDEN_WAIT_MS = 40000;

const realDelay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const writeProgress = (line) => {
    process.stderr.write(`${line}\n`);
};

async function evaluate(page, js) {
    const payload = await page.evaluate(js);
    return payload && typeof payload === 'object' && !Array.isArray(payload) && 'session' in payload && 'data' in payload ? payload.data : payload;
}

async function readCapture(page, options) {
    const result = await page.readNetworkCapture(options);
    if (Array.isArray(result)) return result;
    return Array.isArray(result?.data) ? result.data : [];
}

/**
 * 等数据时轮询页面自己的 Resource Timing 看哪些接口已经回来。抓包缓冲读一次就清空,所以只读两回:
 * 走势和地区到了读一次(看 Google 给没给数据),最后再读一次。窗口被挡住、又露出来时在 stderr 各报一行(PROGRESS)。
 */
export async function exploreTrends(page, kwargs = {}, { now = Date.now, delay = realDelay, progress = writeProgress } = {}) {
    const query = normalizeQuery(kwargs);
    const hot = query.keywords.length === 0;
    const url = exploreUrl(query);
    const deadline = now() + clampTimeout(kwargs.timeout) * 1000 - 5000;
    if (typeof page.startNetworkCapture !== 'function' || await page.startNetworkCapture(CAPTURE_PATTERN) === false) {
        throw new CommandExecutionError(CAPTURE_UNSUPPORTED);
    }
    await page.goto(url, { waitUntil: 'none' });

    // 已经读出来的抓包条目:走势一回来就先读一次,看 Google 是不是暂时不给数据
    const entries = [];
    let retried = false;
    let hiddenSince = null;
    // 正在等哪个词的相关搜索:第几个词、点它之前已经回来几次、从什么时候开始等
    let related = null;
    let state = {};
    while (now() < deadline) {
        await delay(POLL_MS);
        state = await evaluate(page, PAGE_STATE_JS) ?? {};
        const failure = pageFailure(state);
        if (failure) throw failure;
        if (isRateLimited(state)) {
            // 先像平常一样打开一次首页,再查一次;还是太频繁就不再试
            if (retried) throw new CommandExecutionError(RATE_LIMITED);
            retried = true;
            await page.goto(HOME_URL, { waitUntil: 'load' });
            await delay(2000);
            await readCapture(page);
            entries.length = 0;
            await page.goto(url, { waitUntil: 'none' });
            related = null;
            continue;
        }
        if (hot && state.timeUnsupported) throw new CommandExecutionError(TIME_UNSUPPORTED);
        const ready = hot || (callCount(state, RPC.timeline) > 0 && callCount(state, RPC.regions) > 0);
        const loaded = callCount(state, RPC.related);
        const arrived = ready && related !== null && (related.index === 0 ? loaded > 0 : loaded > related.base);
        if (!state.hidden && hiddenSince !== null) {
            progress(PROGRESS.visible);
            hiddenSince = null;
            // 看不见的那段时间页面不请求,不算进相关搜索的等待
            if (related) related.since = now();
        }
        if (!arrived) {
            // 窗口看不见时页面不请求走势和相关搜索:请它到前台,等用户切过去
            if (state.hidden) {
                if (hiddenSince === null) {
                    hiddenSince = now();
                    // 先把查询页切成窗口里当前的标签页,窗口标题就是查询页的;爪爪按标题找到窗口切到前面
                    if (typeof page.cdp === 'function') await page.cdp('Page.bringToFront').catch(() => {});
                    progress(PROGRESS.hidden);
                }
                else if (now() - hiddenSince > HIDDEN_WAIT_MS) {
                    throw new CommandExecutionError(WINDOW_HIDDEN);
                }
                continue;
            }
            if (!ready) continue;
            if (!related) {
                // 走势回来的是空的 [] 就是 Google 暂时不给数据,不必再等相关搜索。还在路上的条目留到后面读
                if (!hot) {
                    entries.push(...await readCapture(page, { retainIncomplete: true }));
                    if (withheld(entries, RPC.timeline)) throw new CommandExecutionError(RATE_LIMITED);
                }
                related = { index: 0, base: 0, since: now() };
            }
            // 走势和地区到了,再要相关搜索:滚到那块,第一个词的自己加载。每轮都再滚一次:
            // 标题可能还没渲染出来,也可能被上面刚画好的图表挤出了视野
            if (related.index === 0) await evaluate(page, REVEAL_RELATED_JS);
            // 热词只等这一块,一直等到时间用完
            if (hot || now() - related.since < RELATED_WAIT_MS) continue;
        }
        // 这个词的相关搜索到了,或者等不来:比较多个词时点下一个
        const next = related.index + 1;
        if (next >= query.keywords.length) break;
        const clicked = await evaluate(page, selectRelatedJs(query.keywords[next]));
        if (!clicked) break;
        related = { index: next, base: loaded, since: now() };
    }

    // 还在路上的请求留到下一次读(OpenCLI 2.0 起支持;不留的话它回来时已经没人收)
    entries.push(...await readCapture(page, { retainIncomplete: true }));
    let row = trendsRow(query, entries);
    if (!row || row.related.length < query.keywords.length) {
        // 最后一个请求可能刚好在路上
        await delay(1500);
        entries.push(...await readCapture(page));
        row = trendsRow(query, entries);
    }
    if (row) return [row];
    if (withheld(entries, hot ? RPC.related : RPC.timeline)) throw new CommandExecutionError(RATE_LIMITED);
    throw new CommandExecutionError(state.hidden ? WINDOW_HIDDEN : NO_DATA_FROM_PAGE);
}

export const command = cli({
    site: 'google-trends',
    name: 'explore',
    access: 'read',
    description: 'Google Trends search interest over time, by region, and related searches',
    domain: 'trends.google.com',
    strategy: Strategy.COOKIE,
    browser: true,
    navigateBefore: false,
    // 页面看不见时图表不请求数据
    defaultWindowMode: 'foreground',
    args: [
        { name: 'keywords', type: 'str', required: false, positional: true, help: 'Up to 5 search terms, comma-separated; empty lists the top and rising searches' },
        { name: 'geo', type: 'string', default: '', required: false, help: 'Country code such as US; empty means worldwide' },
        { name: 'time', type: 'string', default: 'today 5-y', required: false, help: TIME_HELP },
        { name: 'property', type: 'string', default: 'web', required: false, choices: PROPERTY_CHOICES, help: 'Search type' },
        // 声明 timeout,opencli 才按它给整条命令计时;不声明就落到全局 60s
        { name: 'timeout', type: 'int', default: DEFAULT_TIMEOUT_SECONDS, required: false, help: `Seconds to wait for the page (max ${MAX_TIMEOUT_SECONDS})` },
    ],
    columns: ['keywords', 'geo', 'time', 'url'],
    func: async (page, kwargs) => exploreTrends(page, kwargs ?? {}),
});
