import { CommandExecutionError } from '@jackwener/opencli/errors';
import { unwrapBrowserResult } from './collection-helpers.js';
import { resolveXhsRegion } from './region.js';

// 用小红书网页自己的用户搜索查人:打开搜索结果页,点用户看得见的「用户」分类,等页面自己把用户列表取回来,
// 再读页面状态里的 search.userLists。请求全由页面发出,这里只点分类、读状态。
const POLL_ATTEMPTS = 20;
const POLL_SECONDS = 0.5;

export function searchResultUrl(webHost, keyword) {
    const url = new URL(`https://${webHost}/search_result`);
    url.searchParams.set('keyword', keyword);
    url.searchParams.set('source', 'web_search_result_notes');
    return url.toString();
}

// 只点看得见的那个:国际版的筛选里藏着看不见、点不了的诱饵元素
export const CLICK_USER_TAB_JS = `(() => {
  const tab = [...document.querySelectorAll('div.channel')].find((el) => el.textContent.trim() === '用户'
    && el.offsetParent !== null && !el.closest('[aria-hidden="true"]'));
  if (!tab) return false;
  tab.click();
  return true;
})()`;

export function buildReadUsersJs(keyword) {
    return `(() => {
  const unwrap = (value) => (value && value._value !== undefined ? value._value : value && value.value !== undefined ? value.value : value);
  if (/website-login/.test(location.href)) return { blocked: true, href: location.href };
  const search = window.__INITIAL_STATE__ && window.__INITIAL_STATE__.search;
  if (!search) return null;
  const context = unwrap(search.searchUserContext) || {};
  const users = unwrap(search.userLists);
  return {
    ready: context.keyword === ${JSON.stringify(keyword)} && !unwrap(search.isFetchingUserLists) && unwrap(search.fetchUserListsStatus) === 'success',
    users: Array.isArray(users) ? JSON.parse(JSON.stringify(users)) : [],
  };
})()`;
}

/** 搜索结果里的一个用户 → { userId, name, redId, fans, noteCount, followed, isSelf, url };认不出 id 的返回 null。 */
export function mapSearchUser(entry) {
    const userId = String(entry?.id ?? '');
    if (!/^[0-9a-f]{24}$/i.test(userId)) return null;
    const url = new URL(`https://www.xiaohongshu.com/user/profile/${userId}`);
    if (entry.xsecToken) {
        url.searchParams.set('xsec_token', String(entry.xsecToken));
        url.searchParams.set('xsec_source', 'pc_search');
    }
    const noteCount = Number(entry.noteCount);
    return {
        userId,
        name: String(entry.name ?? '').trim(),
        redId: String(entry.redId ?? '').trim(),
        fans: String(entry.fans ?? '').trim(),
        noteCount: Number.isFinite(noteCount) ? noteCount : null,
        followed: entry.followed === true,
        isSelf: entry.isSelf === true,
        url: url.toString(),
    };
}

/** 在账号所在地区的网页里按关键词(小红书号或昵称)搜用户。 */
export async function searchXhsUsers(page, keyword) {
    const { webHost } = await resolveXhsRegion(page);
    await page.goto(searchResultUrl(webHost, keyword));
    await page.wait(2);
    let clicked = false;
    for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
        if (!clicked) clicked = unwrapBrowserResult(await page.evaluate(CLICK_USER_TAB_JS)) === true;
        if (clicked) {
            const state = unwrapBrowserResult(await page.evaluate(buildReadUsersJs(keyword)));
            if (state?.blocked) throw new CommandExecutionError('小红书暂时拦下了这次搜索（提示账号异常），稍后再试');
            if (state?.ready) return state.users.map(mapSearchUser).filter(Boolean);
        }
        await page.wait(POLL_SECONDS);
    }
    throw new CommandExecutionError(clicked ? '小红书的用户搜索没有返回结果，稍后再试' : '搜索页里找不到「用户」分类，可能是小红书网页改版了');
}
