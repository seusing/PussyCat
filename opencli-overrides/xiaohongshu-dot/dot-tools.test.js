// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { AuthRequiredError, CommandExecutionError } from '@jackwener/opencli/errors';

vi.mock('../xiaohongshu/collection-helpers.js', () => ({
    COLLECT_API_PATTERN: 'note/collect/page',
    LIKE_API_PATTERN: 'note/like/page',
    LIKED_PROFILE_TAB: 'liked',
    SAVED_PROFILE_TAB: 'fav',
    readXhsSelf: vi.fn(async (_page, { webHost }) => (webHost === 'www.rednote.com'
        ? { userId: 'self-user', nickname: 'Sing.', redId: '27270862' }
        : { userId: 'other-user', nickname: 'Lll', redId: '95831451165' })),
    fetchXhsCollectionNotes: vi.fn(),
    fetchXhsCollections: vi.fn(),
}));
vi.mock('../xiaohongshu/user-search-helpers.js', () => ({ searchXhsUsers: vi.fn() }));
// 两个地区都登录着、「登录信息」里是国际版那个账号:国际版排第一
const { REDNOTE, MAINLAND } = vi.hoisted(() => ({
    REDNOTE: { region: 'rednote', webHost: 'www.rednote.com' },
    MAINLAND: { region: 'xiaohongshu', webHost: 'www.xiaohongshu.com' },
}));
vi.mock('../xiaohongshu/region.js', () => ({
    resolveXhsRegion: vi.fn(async () => REDNOTE),
    xhsRegionOrder: vi.fn(() => [REDNOTE, MAINLAND]),
    xhsIdToken: vi.fn(async () => 'token'),
}));

const helpers = await import('../xiaohongshu/collection-helpers.js');
const { searchXhsUsers } = await import('../xiaohongshu/user-search-helpers.js');
const region = await import('../xiaohongshu/region.js');
const { composeAccountAnswer, composeCollectionsAnswer, composeNotesAnswer, composeUserAnswer, matchDotTool, runDotTool } = await import('./dot-tools.js');

const note = (n, type = 'video') => ({
    rank: n, id: `6afe9e97000000002b01b0${String(n).padStart(2, '0')}`, title: `标题${n}`, author: `作者${n}`, likes: '1', type,
    url: `https://www.xiaohongshu.com/user/profile/611d0099000000002002cdbd/6afe9e97000000002b01b0${String(n).padStart(2, '0')}?xsec_token=AB${n}%3D&xsec_source=pc_user`,
});
const explore = (n) => `https://www.xiaohongshu.com/explore/6afe9e97000000002b01b0${String(n).padStart(2, '0')}?xsec_token=AB${n}%3D&xsec_source=pc_user`;

describe('matchDotTool', () => {
    it.each([
        ['小红书号 5199273681 是哪个博主？', { kind: 'user', redId: '5199273681' }],
        ['5199273681，这个小红书号是哪个博主', { kind: 'user', redId: '5199273681' }],
        ['帮我查下小红书号:Sing_2024', { kind: 'user', redId: 'Sing_2024' }],
        ['我最近点赞的5个视频标题是什么', { kind: 'liked', count: 5, noteType: 'video' }],
        ['我赞过哪些图文', { kind: 'liked', count: 10, noteType: 'normal' }],
        ['列出我最近收藏的十二篇笔记', { kind: 'saved', count: 12, noteType: '' }],
        ['我有几个收藏夹', { kind: 'collections' }],
        ['收藏夹「旅行」里有哪些视频', { kind: 'saved', count: 10, noteType: 'video', collection: '旅行' }],
        ['我最近点赞的 99 条笔记', { kind: 'liked', count: 30, noteType: '' }],
        ['你查看的当前账户是什么', { kind: 'account' }],
        ['现在登录的是哪个账号', { kind: 'account' }],
        ['我的小红书账号是什么', { kind: 'account' }],
        ['我是谁', { kind: 'account' }],
    ])('%s → 爪爪自己查', (question, expected) => {
        expect(matchDotTool(question)).toEqual(expected);
    });

    it.each([
        '推荐几条讲手机剪辑技巧的视频笔记',
        '怎么看自己点赞过的笔记',
        '我点赞的笔记别人能看到吗',
        '点赞最多的笔记有哪些',
        '我收藏的笔记怎么导出',
        '我的小红书号怎么改',
        '13800138000是哪个运营商',
        '黄金现在的价格是多少',
        '我的账号被限流了怎么办',
        '账号权重是什么',
        '怎么注册账号',
    ])('%s → 照常问点点', (question) => {
        expect(matchDotTool(question)).toBeNull();
    });
});

describe('回答怎么写', () => {
    it('点赞:按要的条数列出,链接换成笔记页,引用卡片同一批', () => {
        const { answer, references } = composeNotesAnswer({ kind: 'liked', count: 2, noteType: '' }, [note(1), note(2, 'normal'), note(3)]);
        expect(answer).toBe(`你最近点赞的 2 篇笔记：\n\n1. [标题1](${explore(1)}) · 作者1\n2. [标题2](${explore(2)}) · 作者2`);
        expect(references).toEqual([
            { noteId: note(1).id, title: '标题1', author: '作者1', noteType: 'video', url: explore(1), quote: '' },
            { noteId: note(2).id, title: '标题2', author: '作者2', noteType: 'normal', url: explore(2), quote: '' },
        ]);
    });

    it('点赞、收藏读回来的笔记有封面就带进卡片', () => {
        const cover = { fileId: '1040g00831vnnipi82i4g5o9c1sqg84h', width: 1920, height: 2560 };
        const { references } = composeNotesAnswer({ kind: 'liked', count: 2, noteType: '' }, [{ ...note(1), cover }, note(2)]);
        expect(references[0].images).toEqual([cover]);
        expect(references[1]).not.toHaveProperty('images');
    });

    it('只要视频:读到的里头视频不够就照实说', () => {
        const rows = [note(1, 'normal'), note(2), note(3, 'normal'), note(4)];
        expect(composeNotesAnswer({ kind: 'liked', count: 5, noteType: 'video' }, rows).answer)
            .toBe(`最近 4 条点赞里只有 2 个视频：\n\n1. [标题2](${explore(2)}) · 作者2\n2. [标题4](${explore(4)}) · 作者4`);
        expect(composeNotesAnswer({ kind: 'liked', count: 5, noteType: 'video' }, [note(1, 'normal')]).answer).toBe('最近 1 条点赞里没有视频。');
        expect(composeNotesAnswer({ kind: 'saved', count: 5, noteType: '' }, []).answer).toBe('你还没有收藏过笔记。');
        expect(composeNotesAnswer({ kind: 'saved', count: 5, noteType: '', collection: '旅行' }, [note(1)]).answer)
            .toBe(`收藏夹「旅行」里的 1 篇笔记：\n\n1. [标题1](${explore(1)}) · 作者1`);
    });

    it('收藏夹列表', () => {
        expect(composeCollectionsAnswer([{ name: '旅行', count: '12', url: 'https://www.xiaohongshu.com/board/b1' }, { name: '[菜谱]', count: '', url: 'https://www.xiaohongshu.com/board/b2' }]))
            .toBe('你有 2 个收藏夹：\n\n1. [旅行](https://www.xiaohongshu.com/board/b1) · 12 篇\n2. [\\[菜谱\\]](https://www.xiaohongshu.com/board/b2)');
        expect(composeCollectionsAnswer([])).toBe('你还没有建收藏夹。');
    });

    it('找博主:小红书号对得上就直接说是谁;对不上列出搜到的人', () => {
        const crane = { userId: 'u1', name: '鶴TheCrane', redId: '5199273681', fans: '3.2万', noteCount: 124, followed: true, isSelf: false, url: 'https://www.xiaohongshu.com/user/profile/u1' };
        expect(composeUserAnswer('5199273681', [crane]))
            .toBe('小红书号 5199273681 是 **鶴TheCrane**：粉丝 3.2万，笔记 124 篇，你已关注。\n\n[打开主页](https://www.xiaohongshu.com/user/profile/u1)');
        expect(composeUserAnswer('5199273681', [{ ...crane, followed: false, isSelf: true }])).toContain('笔记 124 篇，就是你自己。');
        expect(composeUserAnswer('123456', [crane]))
            .toBe('没有找到小红书号是 123456 的用户。搜「123456」搜到的用户有：\n\n1. [鶴TheCrane](https://www.xiaohongshu.com/user/profile/u1) · 小红书号 5199273681 · 粉丝 3.2万');
        expect(composeUserAnswer('123456', [])).toBe('没有找到小红书号是 123456 的用户。');
    });
});

describe('现在用的是哪个账号', () => {
    it('现在用的排第一;另一个地区也登录着就一起说', () => {
        expect(composeAccountAnswer([{ region: 'rednote', nickname: 'Sing.', redId: '27270862' }]))
            .toBe('爪爪现在用的小红书账号是 **Sing.**（国际版，小红书号 27270862）。');
        expect(composeAccountAnswer([
            { region: 'rednote', nickname: 'Sing.', redId: '27270862' },
            { region: 'xiaohongshu', nickname: 'Lll', redId: '95831451165' },
        ])).toBe('爪爪现在用的小红书账号是 **Sing.**（国际版，小红书号 27270862）。\n\n**Lll**（大陆版，小红书号 95831451165）也登录着；两个都登录时，爪爪用「登录信息」里显示的那个。');
        expect(composeAccountAnswer([])).toContain('小红书还没有登录');
    });

    it('按选用的先后读每个登录着的地区;没登录的地区跳过', async () => {
        region.xhsIdToken.mockImplementation(async (_page, { region: name }) => (name === 'rednote' ? 'token' : ''));
        const events = [];
        const result = await runDotTool({}, { kind: 'account' }, { emit: (event) => events.push(event) });
        expect(result.answer).toBe('爪爪现在用的小红书账号是 **Sing.**（国际版，小红书号 27270862）。');
        expect(result.sourceTotal).toBe('爪爪查了登录的账号');
        expect(events.map((event) => event.type)).toEqual(['start', 'status', 'delta', 'done']);

        region.xhsIdToken.mockImplementation(async () => 'token');
        const both = await runDotTool({}, { kind: 'account' }, { emit: () => {} });
        expect(both.answer.startsWith('爪爪现在用的小红书账号是 **Sing.**')).toBe(true);
        expect(both.answer).toContain('**Lll**（大陆版，小红书号 95831451165）也登录着');
    });
});

describe('runDotTool', () => {
    it('按点点回答的事件格式推出去:开始、过程、正文、引用、结束', async () => {
        helpers.fetchXhsCollectionNotes.mockResolvedValueOnce([note(1), note(2, 'normal'), note(3)]);
        const events = [];
        const result = await runDotTool({}, { kind: 'liked', count: 5, noteType: 'video' }, { emit: (event) => events.push(event), conversation: 'conv-9' });
        expect(helpers.fetchXhsCollectionNotes).toHaveBeenLastCalledWith({}, expect.objectContaining({ userId: 'self-user', profileTab: 'liked', limit: 30 }));
        expect(events.map((event) => event.type)).toEqual(['start', 'status', 'delta', 'references', 'done']);
        expect(events[0]).toEqual({ type: 'start', conversationId: 'conv-9', messageId: '' });
        expect(events[1]).toEqual({ type: 'status', text: '读取你的点赞记录' });
        // 出处写明查的是哪个账号的点赞
        expect(events[4]).toEqual({ type: 'done', sourceTotal: '爪爪查了「Sing.」的点赞', interrupted: false });
        expect(result).toMatchObject({ sourceTotal: '爪爪查了「Sing.」的点赞', conversationId: 'conv-9', messageId: '', region: 'rednote' });
        expect(helpers.readXhsSelf).toHaveBeenLastCalledWith({}, REDNOTE);
        expect(result.answer.startsWith('最近 3 条点赞里只有 2 个视频：')).toBe(true);
        expect(result.references).toHaveLength(2);
    });

    it('找博主走网页的用户搜索,没有引用卡片', async () => {
        searchXhsUsers.mockResolvedValueOnce([]);
        const events = [];
        const result = await runDotTool({}, { kind: 'user', redId: '123456' }, { emit: (event) => events.push(event) });
        expect(searchXhsUsers).toHaveBeenLastCalledWith({}, '123456');
        expect(events.map((event) => event.type)).toEqual(['start', 'status', 'delta', 'done']);
        expect(result.answer).toBe('没有找到小红书号是 123456 的用户。');
    });

    it('查不出来:说清楚是哪一步;没登录照原样报', async () => {
        helpers.fetchXhsCollections.mockRejectedValueOnce(new Error('list has not loaded'));
        const attempt = runDotTool({}, { kind: 'collections' }, { emit: () => {} });
        await expect(attempt).rejects.toBeInstanceOf(CommandExecutionError);
        await expect(attempt).rejects.toThrow('没能读到你的收藏夹：list has not loaded');

        const login = new AuthRequiredError('www.xiaohongshu.com', 'not logged in');
        helpers.readXhsSelf.mockRejectedValueOnce(login);
        await expect(runDotTool({}, { kind: 'saved', count: 3, noteType: '' }, { emit: () => {} })).rejects.toBe(login);
    });
});
