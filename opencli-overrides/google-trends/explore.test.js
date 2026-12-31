// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { ArgumentError, AuthRequiredError, CliError, CommandExecutionError } from '@jackwener/opencli/errors';
import {
    CAPTURE_UNSUPPORTED, HOME_URL, NEEDS_SIGN_IN, NO_DATA_FROM_PAGE, PAGE_STATE_JS, PAGE_UNREACHABLE, PROGRESS, RATE_LIMITED, RESOURCE_BUFFER_SIZE,
    REVEAL_RELATED_JS, RPC, TIME_UNSUPPORTED, WINDOW_HIDDEN,
    exploreTrends, exploreUrl, hotWordsFrom, isTime, joinQueryWords, normalizeQuery, payloadsByRpc, regionsFrom, relatedFrom, splitKeywords, timelineFrom, trendsRow,
} from './explore.js';
import { TRENDS_PROGRESS, parseHotWords, parseTrendsResult } from '../../src/features/trends/trendsProtocol';

// 2026-12-09 在真实 Chrome 里抓到的响应(hl=zh-CN)
const samples = JSON.parse(readFileSync(new URL('./samples.test.json', import.meta.url), 'utf8'));
const entry = (rpcid, body) => ({
    url: `https://trends.google.com/_/TrendsUi/data/batchexecute?rpcids=${rpcid}&source-path=%2Fexplore&hl=zh-CN&rt=c`,
    responseStatus: 200,
    responsePreview: body,
});
const entriesOf = (sample) => [
    entry('UZBRtc', ")]}'\n\n20\n[[\"wrb.fr\",\"UZBRtc\",\"[\\\"{}\\\"]\"]]\n"),
    ...(sample.timeline ?? []).map((body) => entry(RPC.timeline, body)),
    ...(sample.regions ?? []).map((body) => entry(RPC.regions, body)),
    ...(sample.related ?? []).map((body) => entry(RPC.related, body)),
];
const day = (time) => new Date(time * 1000).toISOString().slice(0, 10);

describe('normalizeQuery / exploreUrl', () => {
    it('切词:中英文逗号和顿号都算,去空去重;默认全球、过去 5 年、网页搜索', () => {
        expect(splitKeywords(' 露营，徒步, 露营、 ,飞盘 ')).toEqual(['露营', '徒步', '飞盘']);
        expect(normalizeQuery({ keywords: '露营' })).toEqual({ keywords: ['露营'], geo: '', time: 'today 5-y', property: 'web' });
    });

    it('超过 5 个词、地区和时间不合法时报参数错误', () => {
        expect(() => normalizeQuery({ keywords: 'a,b,c,d,e,f' })).toThrow(ArgumentError);
        expect(() => normalizeQuery({ keywords: 'a', geo: 'Japan' })).toThrow(ArgumentError);
        expect(() => normalizeQuery({ keywords: 'a', time: 'today 7-d' })).toThrow(ArgumentError);
        expect(() => normalizeQuery({ keywords: 'a', property: 'shopping' })).toThrow(ArgumentError);
    });

    it('时间:预设的几档,或两个日期;日期要存在、先后不颠倒、不早于 2004 年', () => {
        for (const time of ['now 1-H', 'now 7-d', 'all', '2026-11-01 2026-11-30', '2026-12-10 2026-12-10', '2004-01-01 2004-12-31']) expect(isTime(time), time).toBe(true);
        for (const time of ['', 'now 48-H', '2026-11-30 2026-11-01', '2026-02-30 2026-03-01', '2003-12-31 2004-02-01', '2026-11-01']) expect(isTime(time), time).toBe(false);
    });

    it('关键词留空是查热词,网址里不带 q', () => {
        const query = normalizeQuery({ geo: 'US', time: '2026-11-01 2026-11-30' });
        expect(query.keywords).toEqual([]);
        expect(exploreUrl(query)).toBe('https://trends.google.com/explore?date=2026-11-01%202026-11-30&geo=US&hl=zh-CN');
    });

    it('网址和试通时用的一样:词逐个编码、逗号相连;全球不带 geo,网页搜索不带 gprop', () => {
        expect(exploreUrl(normalizeQuery({ keywords: '露营,徒步', geo: 'jp', time: 'today 12-m', property: 'youtube' })))
            .toBe('https://trends.google.com/explore?q=%E9%9C%B2%E8%90%A5,%E5%BE%92%E6%AD%A5&date=today%2012-m&geo=JP&gprop=youtube&hl=zh-CN');
        expect(exploreUrl(normalizeQuery({ keywords: '露营' })))
            .toBe('https://trends.google.com/explore?q=%E9%9C%B2%E8%90%A5&date=today%205-y&hl=zh-CN');
    });
});

describe('解析抓到的响应', () => {
    it('只认走势、地区、相关搜索三个接口,别的(地图形状)不管', () => {
        const byRpc = payloadsByRpc(entriesOf(samples.single5y));
        expect(Object.keys(byRpc)).toEqual([RPC.timeline, RPC.regions, RPC.related]);
        expect(byRpc[RPC.timeline]).toHaveLength(2);
    });

    it('走势:取到今天为止的那条(不是「与上一时期比」的那条),整数值,最后一个没统计完的点带 partial', () => {
        const timeline = timelineFrom(payloadsByRpc(entriesOf(samples.single5y))[RPC.timeline], ['露营']);
        expect(timeline).toHaveLength(61);
        expect(day(timeline[0].time)).toBe('2021-12-01');
        expect(timeline.find((point) => day(point.time) === '2026-09-01')?.values).toEqual([100]);
        expect(timeline.at(-1)).toMatchObject({ values: [12], partial: true });
        expect(timeline.slice(0, -1).some((point) => point.partial)).toBe(false);
    });

    it('多个词:按起点对齐成一条时间线,每个点各词一个值', () => {
        const timeline = timelineFrom(payloadsByRpc(entriesOf(samples.multi12mJpYoutube))[RPC.timeline], ['露营', '徒步']);
        expect(timeline).toHaveLength(53);
        expect(timeline.at(-2)?.values).toEqual([7, 8]);
        expect(timeline.at(-1)?.partial).toBe(true);
        expect(timeline[1].time - timeline[0].time).toBe(7 * 24 * 3600);
    });

    it('地区:一个词时是各地区热度,多个词时是各地区里各词的占比', () => {
        const single = regionsFrom(payloadsByRpc(entriesOf(samples.single5y))[RPC.regions], ['露营']);
        expect(single[0]).toEqual({ code: 'CN', name: '中国', values: [100] });
        expect(single[1]).toEqual({ code: 'MY', name: '马来西亚', values: [21] });
        const multi = regionsFrom(payloadsByRpc(entriesOf(samples.multi12mJpYoutube))[RPC.regions], ['露营', '徒步']);
        expect(multi).toEqual([
            { code: 'JP-12', name: '千叶县', values: [100, 0] },
            { code: 'JP-13', name: '东京都', values: [42, 58] },
            { code: 'JP-27', name: '大阪府', values: [31, 69] },
        ]);
    });

    it('相关搜索:上升按涨幅、热门按热度,查询词里汉字之间的空格去掉', () => {
        const [camping] = relatedFrom(payloadsByRpc(entriesOf(samples.single5y))[RPC.related], ['露营']);
        expect(camping.keyword).toBe('露营');
        expect(camping.top[0]).toEqual({ query: '露营地', value: 100, change: 30 });
        expect(camping.rising[0]).toEqual({ query: '一起露营吧', value: 8, change: 5000 });
        expect(camping.rising.map((item) => item.query)).toContain('一起露营吧 2');
        expect(camping.rising).toHaveLength(25);
        expect(joinQueryWords('小 红 书')).toBe('小红书');
        expect(joinQueryWords('sam cushing')).toBe('sam cushing');
        // 日文汉字和假名之间也切开了;和拉丁字母之间的空格照留
        expect(joinQueryWords('踊る 大 捜査 線 映画')).toBe('踊る大捜査線映画');
        expect(joinQueryWords('google 搜索技巧')).toBe('google 搜索技巧');
    });

    it('一行结果带上查询条件和探索页网址;走势是空的 [] 时没有结果', () => {
        const query = normalizeQuery({ keywords: '露营' });
        const row = trendsRow(query, entriesOf(samples.single5y));
        expect(row).toMatchObject({ keywords: ['露营'], geo: '', time: 'today 5-y', property: 'web', url: exploreUrl(query) });
        expect(row?.related).toHaveLength(1);
        expect(trendsRow(query, entriesOf({ ...samples.empty, related: [] }))).toBeNull();
    });

    it('热词:上升和热门各 50 条,只有 related 里关键词为空的一组', () => {
        const query = normalizeQuery(samples.hot1mUs.query);
        const row = trendsRow(query, entriesOf(samples.hot1mUs));
        expect(row).toMatchObject({ keywords: [], geo: 'US', time: 'today 1-m', timeline: [], regions: [] });
        const [words] = row.related;
        expect(words.rising).toHaveLength(50);
        expect(words.top).toHaveLength(50);
        expect(words.rising[0]).toEqual({ query: 'michael caine', change: 2050, value: 2 });
        expect(words.top[0]).toEqual({ query: 'weather', value: 100, change: 10 });
        expect(trendsRow(query, entriesOf({ related: samples.empty.timeline.map((body) => body.replaceAll(RPC.timeline, RPC.related)) }))).toBeNull();
    });

    it('2004 年至今没有可比的上一段时间:涨幅是 0 的不算上升', () => {
        expect(hotWordsFrom([[[['', [['facebook', 0, 100], ['google', 0, 68]], [['facebook', 100, 0], ['google', 68, 0]]]]]]))
            .toEqual({ keyword: '', rising: [], top: [{ query: 'facebook', value: 100, change: 0 }, { query: 'google', value: 68, change: 0 }] });
    });

    it('「Google 趋势」页认得命令上报的进度', () => {
        expect(PROGRESS).toEqual(TRENDS_PROGRESS);
    });

    it('「Google 趋势」页原样认得这一行,除了它用不上的 url', () => {
        for (const sample of [samples.single5y, samples.multi12mJpYoutube]) {
            const { url, ...row } = trendsRow(normalizeQuery(sample.query), entriesOf(sample));
            expect(parseTrendsResult([{ url, ...row }])).toEqual(row);
        }
        const hot = trendsRow(normalizeQuery(samples.hot1mUs.query), entriesOf(samples.hot1mUs));
        expect(parseHotWords([hot])).toEqual({ keyword: '', rising: hot.related[0].rising, top: hot.related[0].top });
    });
});

/**
 * 假页面:每次读页面状态按 states 往下走(走完停在最后一个);读抓包第一次给 entries。
 * 时钟只随 delay 前进。
 */
function fakePage({ states, entries = [], capture = true, selectResults = [] }) {
    let clock = 0;
    let stateIndex = 0;
    let captureReads = 0;
    const page = {
        startNetworkCapture: vi.fn(async () => capture),
        goto: vi.fn(async () => {}),
        cdp: vi.fn(async () => ({})),
        readNetworkCapture: vi.fn(async () => (captureReads++ === 0 ? entries : [])),
        evaluate: vi.fn(async (js) => {
            if (js === PAGE_STATE_JS) return states[Math.min(stateIndex++, states.length - 1)];
            if (js === REVEAL_RELATED_JS) return 'heading';
            return selectResults.shift() ?? true;
        }),
    };
    const deps = { now: () => clock, delay: async (ms) => { clock += ms; }, progress: vi.fn() };
    return { page, deps };
}

const calls = (...rpcids) => rpcids.map((rpcid) => ({ rpcid, status: 200 }));
const shown = (rpcids, patch = {}) => ({ href: 'https://trends.google.com/explore?q=x', hidden: false, calls: calls(...rpcids), ...patch });

describe('exploreTrends', () => {
    it('走势和地区到了就滚到相关搜索,相关搜索也到了再一次读出抓包', async () => {
        const { page, deps } = fakePage({
            states: [shown([]), shown([RPC.timeline, RPC.regions]), shown([RPC.timeline, RPC.regions, RPC.related])],
            entries: entriesOf(samples.single5y),
        });
        const [row] = await exploreTrends(page, { keywords: '露营' }, deps);
        expect(page.startNetworkCapture).toHaveBeenCalledWith('/_/TrendsUi/data/batchexecute');
        expect(page.goto).toHaveBeenCalledWith(exploreUrl(normalizeQuery({ keywords: '露营' })), { waitUntil: 'none' });
        expect(page.evaluate).toHaveBeenCalledWith(REVEAL_RELATED_JS);
        // 走势和地区到了读一次,最后再读一次;都留着还在路上的条目
        expect(page.readNetworkCapture.mock.calls).toEqual([[{ retainIncomplete: true }], [{ retainIncomplete: true }]]);
        expect(row.timeline).toHaveLength(61);
        expect(row.related[0].keyword).toBe('露营');
    });

    it('相关搜索还没到时每轮都再滚到那块:标题可能还没渲染出来,也可能被上面的图表挤出了视野', async () => {
        const ready = shown([RPC.timeline, RPC.regions]);
        const { page, deps } = fakePage({
            states: [ready, ready, ready, shown([RPC.timeline, RPC.regions, RPC.related])],
            entries: entriesOf(samples.single5y),
        });
        await exploreTrends(page, { keywords: '露营' }, deps);
        expect(page.evaluate.mock.calls.filter(([js]) => js === REVEAL_RELATED_JS)).toHaveLength(3);
    });

    it('等相关搜索时窗口被挡住:提示并等用户切过去,挡住的时间不算进等待;挡了 40 秒以上报窗口被挡住', async () => {
        const ready = shown([RPC.timeline, RPC.regions]);
        const covered = { ...ready, hidden: true };
        const states = [ready, ...Array(20).fill(covered), ready, ready, shown([RPC.timeline, RPC.regions, RPC.related])];
        const { page, deps } = fakePage({ states, entries: entriesOf(samples.single5y) });
        const [row] = await exploreTrends(page, { keywords: '露营' }, deps);
        expect(row.related[0].keyword).toBe('露营');
        expect(deps.progress.mock.calls).toEqual([[PROGRESS.hidden], [PROGRESS.visible]]);
        // 一直等到相关搜索回来的那一轮
        expect(page.evaluate.mock.calls.filter(([js]) => js === PAGE_STATE_JS)).toHaveLength(states.length);

        const stuck = fakePage({ states: [ready, covered], entries: entriesOf(samples.single5y) });
        await expect(exploreTrends(stuck.page, { keywords: '露营' }, stuck.deps)).rejects.toThrow(WINDOW_HIDDEN);
    });

    it('读抓包时还在路上的请求留到下一次读:相关搜索没齐就隔一会儿再读一次', async () => {
        const { page, deps } = fakePage({
            states: [shown([RPC.timeline, RPC.regions]), shown([RPC.timeline, RPC.regions, RPC.related])],
        });
        page.readNetworkCapture = vi.fn()
            .mockResolvedValueOnce(entriesOf({ ...samples.single5y, related: [] }))
            .mockResolvedValueOnce([entry(RPC.related, undefined)])
            .mockResolvedValueOnce([entry(RPC.related, samples.single5y.related[0])]);
        const [row] = await exploreTrends(page, { keywords: '露营' }, deps);
        expect(page.readNetworkCapture).toHaveBeenCalledTimes(3);
        expect(page.readNetworkCapture).toHaveBeenNthCalledWith(2, { retainIncomplete: true });
        expect(row.related[0].keyword).toBe('露营');
    });

    it('读页面状态时把 Resource Timing 的记录上限调大:默认 250 条,记满之后回来的请求就数不到了', () => {
        const performance = {
            setResourceTimingBufferSize: vi.fn(),
            getEntriesByType: () => [
                { name: 'https://trends.google.com/_/TrendsUi/data/batchexecute?rpcids=g4kJzf&rt=c', responseStatus: 200 },
                { name: 'https://fonts.gstatic.com/s/x.woff2', responseStatus: 200 },
            ],
        };
        const state = runInNewContext(PAGE_STATE_JS, {
            performance,
            URL,
            location: { href: 'https://trends.google.com/explore?q=x' },
            document: { visibilityState: 'visible', title: 'Google 趋势', body: { innerText: '探索搜索趋势' } },
        });
        expect(performance.setResourceTimingBufferSize).toHaveBeenCalledWith(RESOURCE_BUFFER_SIZE);
        expect(JSON.parse(JSON.stringify(state))).toMatchObject({ hidden: false, calls: [{ rpcid: RPC.timeline, status: 200 }], tooMany: false, signIn: false });
    });

    it('比较多个词:第一个词的相关搜索到了,再点第二个词', async () => {
        const { page, deps } = fakePage({
            states: [
                shown([RPC.timeline, RPC.regions]),
                shown([RPC.timeline, RPC.regions, RPC.related]),
                shown([RPC.timeline, RPC.regions, RPC.related, RPC.related]),
            ],
            entries: entriesOf(samples.multi12mJpYoutube),
        });
        const [row] = await exploreTrends(page, { keywords: '露营,徒步' }, deps);
        const scripts = page.evaluate.mock.calls.map(([js]) => js);
        expect(scripts.some((js) => js.includes('"徒步"'))).toBe(true);
        expect(row.timeline.at(-2).values).toEqual([7, 8]);
    });

    it('相关搜索等不来(搜得太少)就不等了,照样返回走势和地区', async () => {
        const { page, deps } = fakePage({
            states: [shown([RPC.timeline, RPC.regions])],
            entries: entriesOf({ ...samples.single5y, related: [] }),
        });
        const [row] = await exploreTrends(page, { keywords: '露营' }, deps);
        expect(row.related).toEqual([]);
    });

    it('走势接口回的是空的 []:马上报查得太频繁,不再等相关搜索', async () => {
        const { page, deps } = fakePage({
            states: [shown([RPC.timeline, RPC.regions])],
            entries: entriesOf({ ...samples.empty, related: [] }),
        });
        await expect(exploreTrends(page, { keywords: '露营' }, deps)).rejects.toThrow(RATE_LIMITED);
        expect(page.evaluate).not.toHaveBeenCalledWith(REVEAL_RELATED_JS);
        expect(page.evaluate.mock.calls.filter(([js]) => js === PAGE_STATE_JS)).toHaveLength(1);
    });

    it('429:先打开一次首页再查;第二次还是 429 就报查得太频繁', async () => {
        const limited = shown([], { tooMany: true });
        const once = fakePage({ states: [limited, shown([RPC.timeline, RPC.regions, RPC.related])], entries: [] });
        once.page.readNetworkCapture = vi.fn()
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce(entriesOf(samples.single5y));
        const [row] = await exploreTrends(once.page, { keywords: '露营' }, once.deps);
        expect(once.page.goto.mock.calls.map(([url]) => url)).toEqual([
            exploreUrl(normalizeQuery({ keywords: '露营' })), HOME_URL, exploreUrl(normalizeQuery({ keywords: '露营' })),
        ]);
        expect(row.timeline).toHaveLength(61);

        const twice = fakePage({ states: [limited] });
        await expect(exploreTrends(twice.page, { keywords: '露营' }, twice.deps)).rejects.toThrow(RATE_LIMITED);
    });

    it('打不开页面、Google 要人机验证:各报各的', async () => {
        const offline = fakePage({ states: [shown([], { href: 'chrome-error://chromewebdata/' })] });
        const error = await exploreTrends(offline.page, { keywords: '露营' }, offline.deps).catch((err) => err);
        expect(error).toBeInstanceOf(CommandExecutionError);
        expect(error.message).toBe(PAGE_UNREACHABLE);

        const sorry = fakePage({ states: [shown([], { href: 'https://www.google.com/sorry/index?continue=x' })] });
        const blocked = await exploreTrends(sorry.page, { keywords: '露营' }, sorry.deps).catch((err) => err);
        expect(blocked).toBeInstanceOf(CliError);
        expect(blocked.code).toBe('SECURITY_BLOCK');
    });

    it('Chrome 没登录 Google:探索页只给登录提示,马上报要先登录,不等到超时', async () => {
        const { page, deps } = fakePage({ states: [shown([], { signIn: true })] });
        const error = await exploreTrends(page, { keywords: '露营' }, deps).catch((err) => err);
        expect(error).toBeInstanceOf(AuthRequiredError);
        expect(error.code).toBe('AUTH_REQUIRED');
        expect(error.message).toBe(NEEDS_SIGN_IN);
        expect(page.evaluate).toHaveBeenCalledTimes(1);
    });

    it('窗口被挡住:请到前台并报告,等用户切过去;挡了 40 秒以上报窗口被挡住', async () => {
        const { page, deps } = fakePage({ states: [shown([RPC.regions], { hidden: true })] });
        await expect(exploreTrends(page, { keywords: '露营' }, deps)).rejects.toThrow(WINDOW_HIDDEN);
        expect(page.cdp).toHaveBeenCalledWith('Page.bringToFront');
        // 先切成当前标签页再报告:爪爪按窗口标题找查询窗口
        expect(page.cdp.mock.invocationCallOrder[0]).toBeLessThan(deps.progress.mock.invocationCallOrder[0]);
        expect(deps.progress.mock.calls).toEqual([[PROGRESS.hidden]]);
        expect(page.evaluate.mock.calls.filter(([js]) => js === PAGE_STATE_JS).length).toBeGreaterThan(40);
    });

    it('窗口被切到前面之后照常取数据,并报告露出来了', async () => {
        const hidden = shown([RPC.regions], { hidden: true });
        const { page, deps } = fakePage({
            states: [hidden, hidden, hidden, shown([RPC.timeline, RPC.regions]), shown([RPC.timeline, RPC.regions, RPC.related])],
            entries: entriesOf(samples.single5y),
        });
        const [row] = await exploreTrends(page, { keywords: '露营' }, deps);
        expect(row.timeline).toHaveLength(61);
        expect(deps.progress.mock.calls).toEqual([[PROGRESS.hidden], [PROGRESS.visible]]);
    });

    it('页面一直没取走势:到时间报页面没有给出数据', async () => {
        const { page, deps } = fakePage({ states: [shown([RPC.regions])] });
        await expect(exploreTrends(page, { keywords: '露营', timeout: 20 }, deps)).rejects.toThrow(NO_DATA_FROM_PAGE);
    });

    it('查热词:没有走势和地区可等,滚到「用户搜索的内容」,那一块到了就读出来', async () => {
        const { page, deps } = fakePage({
            states: [shown([]), ...Array(20).fill(shown([])), shown([RPC.related])],
            entries: entriesOf(samples.hot1mUs),
        });
        const [row] = await exploreTrends(page, { geo: 'US', time: 'today 1-m' }, deps);
        expect(page.goto).toHaveBeenCalledWith('https://trends.google.com/explore?date=today%201-m&geo=US&hl=zh-CN', { waitUntil: 'none' });
        expect(page.evaluate).toHaveBeenCalledWith(REVEAL_RELATED_JS);
        expect(row.related[0].rising[0].query).toBe('michael caine');
    });

    it('查热词:窗口被挡住时提示,露出来后照常取到', async () => {
        const hidden = shown([], { hidden: true });
        const { page, deps } = fakePage({ states: [hidden, hidden, shown([]), shown([RPC.related])], entries: entriesOf(samples.hot1mUs) });
        const [row] = await exploreTrends(page, { geo: 'US', time: 'today 1-m' }, deps);
        expect(row.related[0].top).toHaveLength(50);
        expect(deps.progress.mock.calls).toEqual([[PROGRESS.hidden], [PROGRESS.visible]]);
    });

    it('查热词:页面说不支持所选时间段就马上报;接口回的是空的 [] 就报查得太频繁', async () => {
        const recent = fakePage({ states: [shown([]), shown([], { timeUnsupported: true })] });
        await expect(exploreTrends(recent.page, { time: 'now 1-d' }, recent.deps)).rejects.toThrow(TIME_UNSUPPORTED);
        // 查关键词时页面底部的相关搜索也会这么说,不影响走势和地区
        const word = fakePage({ states: [shown([RPC.timeline, RPC.regions, RPC.related], { timeUnsupported: true })], entries: entriesOf(samples.single5y) });
        await expect(exploreTrends(word.page, { keywords: '露营' }, word.deps)).resolves.toHaveLength(1);

        const limited = fakePage({
            states: [shown([RPC.related])],
            entries: entriesOf({ related: samples.empty.timeline.map((body) => body.replaceAll(RPC.timeline, RPC.related)) }),
        });
        await expect(exploreTrends(limited.page, { time: 'today 1-m' }, limited.deps)).rejects.toThrow(RATE_LIMITED);
    });

    it('扩展不支持抓包时直接报错,不打开页面', async () => {
        const { page, deps } = fakePage({ states: [], capture: false });
        await expect(exploreTrends(page, { keywords: '露营' }, deps)).rejects.toThrow(CAPTURE_UNSUPPORTED);
        expect(page.goto).not.toHaveBeenCalled();
    });
});
