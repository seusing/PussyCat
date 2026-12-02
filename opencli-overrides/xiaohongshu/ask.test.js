// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { ArgumentError } from '@jackwener/opencli/errors';

vi.mock('../xiaohongshu-dot/chat-helpers.js', () => ({ dotAnswer: vi.fn() }));

const { dotAnswer } = await import('../xiaohongshu-dot/chat-helpers.js');
const { askRow, runXhsAsk } = await import('./ask.js');

// 零宽空格用码位写,免得在源码里变成看不见的字符
const ZWSP = String.fromCharCode(0x200b);
const reference = (n, extra = {}) => ({
    noteId: `6a6df95f00000000260370${String(n).padStart(2, '0')}`,
    title: `笔记${n}`,
    author: `作者${n}`,
    noteType: 'video',
    url: `https://www.xiaohongshu.com/explore/6a6df95f00000000260370${String(n).padStart(2, '0')}`,
    quote: `摘录${n}`,
    ...extra,
});
const result = (extra = {}) => ({
    answer: '答', sourceTotal: 'ai总结6篇笔记生成', references: [], conversationId: 'conv-1', messageId: 'msg-1', region: 'rednote', ...extra,
});

describe('askRow', () => {
    it('引用按 source-limit 截断,排好名次;摘要列前 5 条;正文去掉配图标签和零宽空格', () => {
        const references = [1, 2, 3, 4, 5, 6].map((n) => reference(n));
        references[1] = reference(2, { noteType: '', quote: '' });
        const row = askRow(result({
            answer: `去${ZWSP}**肇庆**${ZWSP}<div class="ai-msg-image-item"><img data-noteId="x" /></div>吧`,
            references,
        }), { query: '周末去哪', sourceLimit: 6 });
        expect(row).toMatchObject({
            query: '周末去哪',
            answer: '去**肇庆**吧',
            source_count: 6,
            source_total_text: 'ai总结6篇笔记生成',
            warning: '',
            message_id: 'msg-1',
            conversation_id: 'conv-1',
        });
        expect(row.sources[0]).toEqual({
            rank: 1, title: '笔记1', url: references[0].url, note_id: references[0].noteId, author: '作者1', note_type: 'video', quote: '摘录1',
        });
        expect(row.sources[1]).toEqual({ rank: 2, title: '笔记2', url: references[1].url, note_id: references[1].noteId, author: '作者2' });
        expect(row.sources_summary.split('\n')).toEqual(['1. 笔记1 - 作者1', '2. 笔记2 - 作者2', '3. 笔记3 - 作者3', '4. 笔记4 - 作者4', '5. 笔记5 - 作者5']);
        expect(askRow(result({ references }), { query: 'q', sourceLimit: 2 }).sources.map((source) => source.rank)).toEqual([1, 2]);
    });

    it('有回答没引用:和上游一样给出提示', () => {
        expect(askRow(result(), { query: 'q', sourceLimit: 10 })).toMatchObject({
            source_count: 0, sources: [], sources_summary: '', warning: 'Xiaohongshu 点点 returned an answer but no citation sources.',
        });
    });
});

describe('xiaohongshu ask', () => {
    it('交给点点的共用逻辑去问(按账号选站),不写进度事件;引用至少取 10 条', async () => {
        dotAnswer.mockResolvedValue(result({ references: [reference(1)] }));
        const page = {};
        const rows = await runXhsAsk(page, { query: '  小红书号 5199273681 是谁？ ', 'source-limit': 3 });
        expect(dotAnswer).toHaveBeenLastCalledWith(page, { query: '小红书号 5199273681 是谁？', timeout: 90 }, expect.objectContaining({ referenceSize: 10 }));
        const { emit } = dotAnswer.mock.lastCall[2];
        const write = vi.spyOn(process.stderr, 'write');
        emit({ type: 'delta', text: '答' });
        expect(write).not.toHaveBeenCalled();
        write.mockRestore();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ query: '小红书号 5199273681 是谁？', source_count: 1 });

        await runXhsAsk(page, { query: '问', timeout: 120, 'source-limit': 30 });
        expect(dotAnswer).toHaveBeenLastCalledWith(page, { query: '问', timeout: 120 }, expect.objectContaining({ referenceSize: 30 }));
    });

    it('参数越界或没有问题时直接报参数错误,不去问', async () => {
        dotAnswer.mockClear();
        await expect(runXhsAsk({}, { query: '' })).rejects.toBeInstanceOf(ArgumentError);
        await expect(runXhsAsk({}, { query: '问', timeout: 0 })).rejects.toBeInstanceOf(ArgumentError);
        await expect(runXhsAsk({}, { query: '问', timeout: 181 })).rejects.toBeInstanceOf(ArgumentError);
        await expect(runXhsAsk({}, { query: '问', 'source-limit': 51 })).rejects.toBeInstanceOf(ArgumentError);
        expect(dotAnswer).not.toHaveBeenCalled();
    });
});
