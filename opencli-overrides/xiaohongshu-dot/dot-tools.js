import { AuthRequiredError, CommandExecutionError } from '@jackwener/opencli/errors';
import {
    COLLECT_API_PATTERN, fetchXhsCollectionNotes, fetchXhsCollections, LIKE_API_PATTERN, LIKED_PROFILE_TAB, readXhsSelf, SAVED_PROFILE_TAB,
} from '../xiaohongshu/collection-helpers.js';
import { resolveXhsRegion, xhsIdToken } from '../xiaohongshu/region.js';
import { searchXhsUsers } from '../xiaohongshu/user-search-helpers.js';

// 网页版点点只会搜笔记、总结笔记:不会搜用户,也看不到账号里的点赞和收藏(大陆站、国际版都一样)。
// 问到这几类时爪爪自己去小红书网页里查(和「点赞」「收藏」命令同一套做法、用户搜索走网页自己的搜索页),
// 把结果写成一段回答,照点点回答的事件格式推给对话窗口。认不准的问题照常交给点点。
// 点赞、收藏的问题另有要求(「关于排版的」「总结一下」)时,读出的笔记连同问题交给点点答。

const DEFAULT_COUNT = 10;
const MAX_COUNT = 30;
// 点赞、收藏另有要求时交给点点读的条数:一次贴 20 个笔记链接,点点能逐篇读完
const NOTES_FOR_DOT = 20;
const CN_DIGITS = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function parseCount(text) {
    if (/^\d+$/.test(text)) return Number(text);
    const tens = /^([一二两三四五六七八九])?十([一二三四五六七八九])?$/.exec(text);
    if (tens) return (tens[1] ? CN_DIGITS[tens[1]] : 1) * 10 + (tens[2] ? CN_DIGITS[tens[2]] : 0);
    return CN_DIGITS[text] ?? NaN;
}

const COUNT = /(\d{1,3}|[一二两三四五六七八九十]{1,3})\s*(?:个|条|篇|部)/;
// 要的是一份清单:问「哪些、什么、最近、几个」之类;「怎么看自己的点赞」这种问用法的不算
const LIST_CUE = /哪些|什么|列(?:出|一下|个)|最近|标题|看看|有哪|几(?:个|条|篇)|多少|清单|列表/;
const SELF = /我|自己/;
// 没说「我」,但问的是「点赞的帖子」「最近收藏的 5 篇」这种:在点点里问,指的就是自己的。
// 说了是别人的(「这个博主点赞的帖子」「她收藏的笔记」)不算
const OWN_NOTES = /(?:点赞|点过赞|点了赞|赞过|收藏)过?的\s*(?:(?:\d{1,3}|[一二两三四五六七八九十]{1,3})\s*(?:个|条|篇|部)\s*)?(?:帖子|笔记|内容|视频|图文)|(?:点赞|点过赞|点了赞|赞过|收藏)过?的\s*(?:\d{1,3}|[一二两三四五六七八九十]{1,3})\s*(?:个|条|篇|部)/;
const OTHERS = /博主|他|她|别人|对方|\bta\b/i;
const LIKED = /点赞|点过赞|点了赞|赞过/;
const SAVED = /收藏/;
const COLLECTIONS = /收藏夹|专辑/;
const NAMED_COLLECTION = /收藏夹\s*[「“"《]([^」”"》]{1,40})[」”"》]/;
// 小红书号:写在「小红书号」后面,或者是一串 6–12 位数字、句子里在问是谁
const RED_ID_AFTER = /(?:小红书号|红书号|小红书\s*id|xhs\s*id)\s*(?:是|为|[:：])?\s*([A-Za-z0-9][\w.-]{2,23})/i;
const BARE_RED_ID = /(?<![\w.])(\d{6,12})(?![\w.])/;
const ASKS_WHO = /博主|是谁|哪位|谁的|账号|主页|用户|小红书号|红书号/;
// 清单问法里的常用字词。点赞、收藏的问题去掉它们(和收藏夹名)还剩别的字,就是另有要求
// (「关于排版的」「总结一下」):读出笔记交给点点去答,不直接列清单
const LIST_WORDS = /请问|请|麻烦|帮我|帮忙|给我|告诉我|一下|最近|近期|哪些|哪几|什么|多少|列出|列个|输出|看看|看下|显示|查询|查查|查|找|清单|列表|标题|点过赞|点了赞|点赞|赞过|赞|收藏夹|收藏|专辑|帖子|笔记|内容|视频|图文|图片|所有|全部|一共|能|可以|你|我|自己|的|了|过|是|有|都|在|里|中|吗|呢|吧|啊|几|篇|个|条|部|\d+|[一二两三四五六七八九十]|[\s\p{P}\p{S}]/gu;
// 问「现在用的是哪个账号」:「当前、现在、登录的、你看的……」接「账号是什么 / 是哪个」,或者「用的哪个账号」「我是谁」。
// 「我的账号被限流了怎么办」「账号权重是什么」这类不算
const ASKS_ACCOUNT = /(?:当前|现在|目前|你看的|你查看的|你查的|你用的|在用的|登录的|登着的|我的)[^，。？?！!]{0,6}(?:账户|账号|帐号|帐户).?(?:是什么|是哪个|是谁|叫什么|是啥)|(?:用|登录|登|看|查)[^，。？?！!]{0,4}哪一?个(?:账户|账号|帐号|帐户|号)|我是谁/;

function noteTypeOf(question) {
    if (/视频/.test(question)) return 'video';
    if (/图文|图片/.test(question)) return 'normal';
    return '';
}

function countOf(question) {
    const match = COUNT.exec(question);
    const value = match ? parseCount(match[1]) : NaN;
    return Number.isInteger(value) && value > 0 ? Math.min(value, MAX_COUNT) : DEFAULT_COUNT;
}

const hasTopic = (text) => text.replace(NAMED_COLLECTION, '').replace(LIST_WORDS, '') !== '';

function notesTool(kind, text, collection) {
    return {
        kind, count: countOf(text), noteType: noteTypeOf(text),
        ...(collection ? { collection } : {}),
        ...(hasTopic(text) ? { topic: true } : {}),
    };
}

/**
 * 这个问题要不要爪爪自己查;不要就返回 null(交给点点)。点赞、收藏带 topic 时读出笔记再交给点点答。
 * @returns {null | { kind: 'user', redId: string } | { kind: 'account' } | { kind: 'liked' | 'saved', count: number, noteType: '' | 'video' | 'normal', collection?: string, topic?: true } | { kind: 'collections' }}
 */
export function matchDotTool(question) {
    const text = String(question ?? '').trim();
    if (!text) return null;
    const redId = RED_ID_AFTER.exec(text)?.[1] ?? (ASKS_WHO.test(text) ? BARE_RED_ID.exec(text)?.[1] : undefined);
    if (redId) return { kind: 'user', redId };
    if (ASKS_ACCOUNT.test(text)) return { kind: 'account' };
    const named = NAMED_COLLECTION.exec(text)?.[1]?.trim();
    if (named) return notesTool('saved', text, named);
    const wantsList = LIST_CUE.test(text) || COUNT.test(text);
    const own = SELF.test(text) || (OWN_NOTES.test(text) && !OTHERS.test(text));
    if (!own || !wantsList) return null;
    if (COLLECTIONS.test(text)) return { kind: 'collections' };
    if (LIKED.test(text)) return notesTool('liked', text);
    if (SAVED.test(text)) return notesTool('saved', text);
    return null;
}

// —— 回答怎么写 ——

const linkText = (text) => String(text || '').replace(/[[\]]/g, (char) => `\\${char}`);

function exploreUrl(row) {
    const token = /[?&]xsec_token=([^&#]+)/.exec(String(row.url ?? ''))?.[1];
    const url = new URL(`https://www.xiaohongshu.com/explore/${row.id}`);
    if (token) {
        url.searchParams.set('xsec_token', decodeURIComponent(token));
        url.searchParams.set('xsec_source', 'pc_user');
    }
    return url.toString();
}

const verbOf = (tool) => (tool.kind === 'liked' ? '点赞' : '收藏');
const pickRows = (tool, rows) => (tool.noteType ? rows.filter((row) => row.type === tool.noteType) : rows).slice(0, tool.count);

function toReference(row) {
    return {
        noteId: String(row.id),
        title: String(row.title || '').trim(),
        author: String(row.author || '').trim(),
        noteType: row.type === 'video' ? 'video' : 'normal',
        url: exploreUrl(row),
        quote: '',
        ...(row.cover ? { images: [row.cover] } : {}),
    };
}

/** 点赞、收藏读回来的笔记 → 回答正文和引用卡片。rows 是「点赞」「收藏」命令的输出行。 */
export function composeNotesAnswer(tool, rows) {
    const verb = verbOf(tool);
    const what = tool.noteType === 'video' ? '视频' : tool.noteType === 'normal' ? '图文笔记' : '笔记';
    const unit = tool.noteType === 'video' ? '个' : '篇';
    const picked = pickRows(tool, rows);
    const scope = tool.collection ? `收藏夹「${tool.collection}」里` : `最近 ${rows.length} 条${verb}里`;
    let heading;
    if (rows.length === 0) heading = tool.collection ? `收藏夹「${tool.collection}」里还没有笔记。` : `你还没有${verb}过笔记。`;
    else if (picked.length === 0) heading = `${scope}没有${what}。`;
    else if (tool.noteType && picked.length < tool.count) heading = `${scope}只有 ${picked.length} ${unit}${what}：`;
    else heading = tool.collection
        ? `收藏夹「${tool.collection}」里的 ${picked.length} ${unit}${what}：`
        : `你最近${verb}的 ${picked.length} ${unit}${what}：`;
    const lines = picked.map((row, index) => `${index + 1}. [${linkText(row.title || '无标题笔记')}](${exploreUrl(row)})${row.author ? ` · ${row.author}` : ''}`);
    return {
        answer: [heading, ...(lines.length ? [lines.join('\n')] : [])].join('\n\n'),
        references: picked.map(toReference),
    };
}

/**
 * 交给点点的提问:这批笔记一行一篇,标题加笔记页链接,再接原问题。
 * 点点多数时候按链接逐篇读;偶尔不打开链接、改去搜索,这时标题是它手上唯一的依据。
 */
export function composeNotesQuestion(tool, notes, question) {
    const scope = tool.collection
        ? `我收藏夹「${tool.collection}」里的 ${notes.length} 篇笔记`
        : `我最近${verbOf(tool)}的 ${notes.length} 篇笔记`;
    const lines = notes.map((row) => [String(row.title || '').trim(), exploreUrl(row)].filter(Boolean).join(' '));
    return `下面是${scope}：\n${lines.join('\n')}\n\n只根据上面这些笔记回答：${question}`;
}

// 比对时去掉空白、点点排版插的零宽字符(Cf),以及点点复述标题时常省掉的表情(So、Sk 和表情后的变体符 M)
const plain = (text) => String(text || '').replace(/[\s\p{Cf}\p{M}\p{So}\p{Sk}]/gu, '').toLowerCase();

/** 点点回答里提到的笔记,按提到的先后排:认笔记 id 的前 8 位,或 4 个字以上的完整标题。 */
export function notesCitedIn(answer, notes) {
    const text = plain(answer);
    return notes
        .map((row) => {
            const title = plain(row.title);
            const hits = [text.indexOf(String(row.id).slice(0, 8).toLowerCase()), title.length >= 4 ? text.indexOf(title) : -1].filter((at) => at >= 0);
            return { row, at: hits.length ? Math.min(...hits) : -1 };
        })
        .filter(({ at }) => at >= 0)
        .sort((a, b) => a.at - b.at)
        .map(({ row }) => row);
}

/** 收藏夹列表 → 回答正文。rows 是「收藏」命令 --list-collections 的输出行。 */
export function composeCollectionsAnswer(rows) {
    if (rows.length === 0) return '你还没有建收藏夹。';
    const lines = rows.map((row, index) => `${index + 1}. [${linkText(row.name)}](${row.url})${row.count ? ` · ${row.count} 篇` : ''}`);
    return `你有 ${rows.length} 个收藏夹：\n\n${lines.join('\n')}`;
}

const REGION_LABELS = { xiaohongshu: '大陆版', rednote: '国际版' };
const describeAccount = ({ region, nickname, redId }) => `**${nickname || '没有昵称的账号'}**（${REGION_LABELS[region] ?? region}${redId ? `，小红书号 ${redId}` : ''}）`;

/** 爪爪现在用的账号(「登录信息」里显示的那个)→ 回答正文;没登录时 account 为 null。 */
export function composeAccountAnswer(account) {
    if (!account) return '小红书还没有登录：在 Chrome 里登录大陆版 xiaohongshu.com 或国际版 rednote.com 后再问。';
    return `爪爪现在用的小红书账号是 ${describeAccount(account)}。`;
}

/** 按小红书号搜到的用户 → 回答正文。users 是 searchXhsUsers 的结果。 */
export function composeUserAnswer(redId, users) {
    const wanted = redId.toLowerCase();
    const exact = users.find((user) => user.redId.toLowerCase() === wanted);
    if (exact) {
        const facts = [exact.fans && `粉丝 ${exact.fans}`, exact.noteCount !== null && `笔记 ${exact.noteCount} 篇`].filter(Boolean);
        const relation = exact.isSelf ? '，就是你自己' : exact.followed ? '，你已关注' : '';
        return `小红书号 ${redId} 是 **${exact.name}**${facts.length ? `：${facts.join('，')}` : ''}${relation}。\n\n[打开主页](${exact.url})`;
    }
    if (users.length === 0) return `没有找到小红书号是 ${redId} 的用户。`;
    const lines = users.slice(0, 5).map((user, index) => `${index + 1}. [${linkText(user.name)}](${user.url})${user.redId ? ` · 小红书号 ${user.redId}` : ''}${user.fans ? ` · 粉丝 ${user.fans}` : ''}`);
    return `没有找到小红书号是 ${redId} 的用户。搜「${redId}」搜到的用户有：\n\n${lines.join('\n')}`;
}

// —— 去小红书网页里查 ——

const STEPS = {
    user: '在小红书搜索这个小红书号',
    account: '查看登录的账号',
    liked: '读取你的点赞记录',
    saved: '读取你的收藏',
    collections: '读取你的收藏夹',
};
// 出处说明;点赞、收藏、收藏夹写明查的是哪个账号(两个地区都登录着时一眼看得出)
const SOURCES = {
    user: () => '爪爪用小红书的用户搜索查到',
    account: () => '爪爪查了登录的账号',
    liked: (owner) => `爪爪查了${owner}的点赞`,
    saved: (owner) => `爪爪查了${owner}的收藏`,
    collections: (owner) => `爪爪查了${owner}的收藏夹`,
};
const ownerOf = (self) => (self.nickname ? `「${self.nickname}」` : '你');
const FAILURES = {
    user: '没能搜到这个小红书号',
    account: '没能读到登录的账号',
    liked: '没能读到你的点赞记录',
    saved: '没能读到你的收藏',
    collections: '没能读到你的收藏夹',
};

async function lookUp(page, tool) {
    if (tool.kind === 'user') {
        return { answer: composeUserAnswer(tool.redId, await searchXhsUsers(page, tool.redId)), references: [], sourceTotal: SOURCES.user() };
    }
    if (tool.kind === 'account') {
        // 只说「登录信息」里那个账号,也就是爪爪的命令用的那个;另一个地区登录着也不提
        const current = await resolveXhsRegion(page);
        const account = (await xhsIdToken(page, current)) ? { region: current.region, ...(await readXhsSelf(page, current)) } : null;
        return { answer: composeAccountAnswer(account), references: [], sourceTotal: SOURCES.account() };
    }
    const self = await readXhsSelf(page, await resolveXhsRegion(page));
    const { userId } = self;
    const sourceTotal = SOURCES[tool.kind](ownerOf(self));
    if (tool.kind === 'collections') {
        return { answer: composeCollectionsAnswer(await fetchXhsCollections(page, { userId, limit: 50 })), references: [], sourceTotal };
    }
    // 另有要求时读固定这么多条交给点点,不按问题里的条数
    const scan = tool.topic ? { ...tool, count: NOTES_FOR_DOT } : tool;
    // 只要视频或图文时多读一些再挑,免得最近几条恰好都是另一种
    const limit = scan.noteType ? Math.min(100, Math.max(scan.count * 3, MAX_COUNT)) : scan.count;
    const rows = await fetchXhsCollectionNotes(page, tool.kind === 'liked'
        ? { userId, profileTab: LIKED_PROFILE_TAB, apiPattern: LIKE_API_PATTERN, limit, emptyLabel: 'liked' }
        : { userId, profileTab: SAVED_PROFILE_TAB, apiPattern: COLLECT_API_PATTERN, limit, collection: tool.collection, emptyLabel: tool.collection ? `collection ${tool.collection}` : 'saved' });
    const notes = tool.topic ? pickRows(scan, rows) : [];
    if (notes.length) {
        const scope = tool.collection ? `收藏夹「${tool.collection}」里的 ${notes.length} 篇笔记` : `最近 ${notes.length} 条${verbOf(tool)}`;
        return { notes, sourceTotal: `爪爪读了${ownerOf(self)}${scope}交给点点` };
    }
    // 没有可读的笔记时照清单的写法说明(「你还没有点赞过笔记。」之类),不必问点点
    return { ...composeNotesAnswer(scan, rows), sourceTotal };
}

/** 把爪爪读出的笔记连同原问题交给点点;出处和引用卡片换成这批笔记,其余事件照点点的原样推。 */
async function askDotAboutNotes(tool, { notes, sourceTotal }, { emit, question, ask }) {
    let done = null;
    const result = await ask(composeNotesQuestion(tool, notes, question), (event) => {
        if (event.type === 'done') done = event;
        else if (event.type !== 'references') emit(event);
    });
    const references = done?.interrupted ? [] : notesCitedIn(result.answer, notes).map(toReference);
    if (references.length) emit({ type: 'references', items: references });
    emit({ ...done, sourceTotal });
    return { ...result, sourceTotal, references };
}

/**
 * 爪爪自己查,结果按点点回答的事件格式推出去(开始、过程、正文、引用、结束),返回值与 dotAnswer 相同。
 * 点赞、收藏另有要求(tool.topic)时,读出的笔记经 ask(提问, emit) 交给点点答,ask 的返回值与 dotAnswer 相同。
 * 会把当前标签带到账号主页或搜索页;下次问点点时 openDotPage 会把它带回点点页面。
 */
export async function runDotTool(page, tool, { emit, conversation, question, ask }) {
    const conversationId = String(conversation || '');
    emit({ type: 'start', conversationId, messageId: '' });
    emit({ type: 'status', text: STEPS[tool.kind] });
    let result;
    try {
        result = await lookUp(page, tool);
    }
    catch (error) {
        if (error instanceof AuthRequiredError) throw error;
        const detail = error instanceof Error && error.message ? `：${error.message}` : '';
        throw new CommandExecutionError(`${FAILURES[tool.kind]}${detail}`);
    }
    if (result.notes) return askDotAboutNotes(tool, result, { emit, question, ask });
    const { region } = await resolveXhsRegion(page);
    emit({ type: 'delta', text: result.answer });
    if (result.references.length) emit({ type: 'references', items: result.references });
    emit({ type: 'done', sourceTotal: result.sourceTotal, interrupted: false });
    return { answer: result.answer, sourceTotal: result.sourceTotal, references: result.references, conversationId, messageId: '', region };
}
