// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { CommandExecutionError } from '@jackwener/opencli/errors';
import { CLICK_USER_TAB_JS, mapSearchUser, searchResultUrl, searchXhsUsers } from './user-search-helpers.js';

const CRANE = {
    id: '650c6fd000000000120070e5', name: '鶴TheCrane', redId: '5199273681', fans: '3.2万', noteCount: 124,
    followed: true, isSelf: false, xsecToken: 'ABEW=', image: 'https://sns-avatar-qc.xhscdn.com/avatar/x',
};

// 假的搜索页:点了「用户」之后,第 readyAfter 次读状态时用户列表到齐
function fakeSearchPage({ loggedIn = 'rednote', hasTab = true, readyAfter = 2, users = [CRANE], blocked = false } = {}) {
    let clicked = false;
    let reads = 0;
    return {
        goto: vi.fn(async () => {}),
        wait: vi.fn(async () => {}),
        getCookies: vi.fn(async ({ url }) => ((url.includes('rednote') ? 'rednote' : 'xiaohongshu') === loggedIn ? [{ name: 'id_token', value: 't' }] : [])),
        evaluate: vi.fn(async (js) => {
            if (js === CLICK_USER_TAB_JS) {
                clicked = hasTab;
                return hasTab;
            }
            if (blocked) return { blocked: true, href: 'https://www.rednote.com/website-login/error?error_code=300011' };
            reads += 1;
            return clicked && reads >= readyAfter ? { ready: true, users } : { ready: false, users: [] };
        }),
    };
}

describe('mapSearchUser', () => {
    it('取页面用户列表里要用的字段,主页链接带上 xsec_token', () => {
        expect(mapSearchUser(CRANE)).toEqual({
            userId: CRANE.id, name: '鶴TheCrane', redId: '5199273681', fans: '3.2万', noteCount: 124, followed: true, isSelf: false,
            url: `https://www.xiaohongshu.com/user/profile/${CRANE.id}?xsec_token=ABEW%3D&xsec_source=pc_search`,
        });
        expect(mapSearchUser({ id: 'bad' })).toBeNull();
    });
});

describe('searchXhsUsers', () => {
    it('在账号所在地区打开搜索页,点「用户」分类,等页面把用户列表取回来', async () => {
        const page = fakeSearchPage();
        const users = await searchXhsUsers(page, '5199273681');
        expect(page.goto).toHaveBeenCalledWith(searchResultUrl('www.rednote.com', '5199273681'));
        expect(searchResultUrl('www.rednote.com', '5199273681')).toBe('https://www.rednote.com/search_result?keyword=5199273681&source=web_search_result_notes');
        expect(users.map((user) => user.name)).toEqual(['鶴TheCrane']);
        expect(page.evaluate.mock.calls.filter(([js]) => js === CLICK_USER_TAB_JS)).toHaveLength(1);
    });

    it('被小红书拦下(跳到登录错误页)、找不到「用户」分类:报中文原因', async () => {
        await expect(searchXhsUsers(fakeSearchPage({ loggedIn: 'xiaohongshu', blocked: true }), '1'))
            .rejects.toThrow('小红书暂时拦下了这次搜索');
        const noTab = searchXhsUsers(fakeSearchPage({ hasTab: false }), '1');
        await expect(noTab).rejects.toBeInstanceOf(CommandExecutionError);
        await expect(noTab).rejects.toThrow('找不到「用户」分类');
    });
});
