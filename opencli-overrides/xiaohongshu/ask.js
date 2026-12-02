import { cli, Strategy } from '@jackwener/opencli/registry';
import { ArgumentError } from '@jackwener/opencli/errors';
import { dotAnswer } from '../xiaohongshu-dot/chat-helpers.js';

// 爪爪版「问小红书点点」:替换上游只认大陆站 /ai_chat 的 ask。账号登在哪边就去哪边问
// (大陆站 www.xiaohongshu.com 或国际版 www.rednote.com),提问、等回答、取引用都和点点对话同一套
// (xiaohongshu-dot/chat-helpers.js)。参数和输出列与上游一致;不写进度事件,stderr 保持干净。

function boundedInteger(raw, defaultValue, min, max, label) {
    const value = raw ?? defaultValue;
    const parsed = typeof value === 'number' ? value : /^\d+$/.test(String(value)) ? Number(value) : NaN;
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        throw new ArgumentError(`${label} must be an integer between ${min} and ${max}, got ${JSON.stringify(raw)}`);
    }
    return parsed;
}

export const parseAskTimeout = (raw) => boundedInteger(raw, 90, 1, 180, '--timeout');
export const parseAskLimit = (raw) => boundedInteger(raw, 10, 1, 50, '--source-limit');

// 与上游一致:去掉页面标签(点点的配图块)和零宽空格(点点给粗体两边垫的)
const ZWSP = String.fromCharCode(0x200b);
const cleanText = (value) => String(value ?? '').replace(/<[^>]+>/g, '').split(ZWSP).join('').replace(/\r\n/g, '\n').trim();

/** 点点的一次回答 → ask 的输出行(列与上游相同)。 */
export function askRow(result, { query, sourceLimit }) {
    const sources = result.references.slice(0, sourceLimit).map((item, index) => ({
        rank: index + 1,
        title: item.title,
        url: item.url,
        note_id: item.noteId,
        author: item.author,
        ...(item.noteType ? { note_type: item.noteType } : {}),
        ...(item.quote ? { quote: item.quote } : {}),
    }));
    const answer = cleanText(result.answer);
    return {
        query,
        answer,
        source_count: sources.length,
        source_total_text: result.sourceTotal,
        sources_summary: sources.slice(0, 5)
            .map((source) => `${source.rank}. ${source.title || source.note_id}${source.author ? ` - ${source.author}` : ''}`)
            .join('\n'),
        sources,
        warning: sources.length === 0 && answer ? 'Xiaohongshu 点点 returned an answer but no citation sources.' : '',
        message_id: result.messageId,
        conversation_id: result.conversationId,
    };
}

export async function runXhsAsk(page, kwargs = {}) {
    const query = String(kwargs.query ?? '').trim();
    if (!query) throw new ArgumentError('query is required');
    const timeout = parseAskTimeout(kwargs.timeout);
    const sourceLimit = parseAskLimit(kwargs['source-limit']);
    const result = await dotAnswer(page, { query, timeout }, { emit: () => {}, referenceSize: Math.max(sourceLimit, 10) });
    return [askRow(result, { query, sourceLimit })];
}

export const command = cli({
    site: 'xiaohongshu',
    name: 'ask',
    access: 'write',
    description: 'Ask 小红书点点 and return the answer with citation sources.',
    domain: 'www.xiaohongshu.com',
    strategy: Strategy.COOKIE,
    browser: true,
    navigateBefore: false,
    args: [
        { name: 'query', positional: true, required: true, help: 'Question for 点点' },
        { name: 'timeout', type: 'int', default: 90, help: 'Seconds to wait for the 点点 answer' },
        { name: 'source-limit', type: 'int', default: 10, help: 'Maximum citation sources to return' },
    ],
    columns: ['query', 'answer', 'source_count', 'source_total_text', 'sources_summary', 'sources', 'warning', 'message_id', 'conversation_id'],
    func: runXhsAsk,
});
