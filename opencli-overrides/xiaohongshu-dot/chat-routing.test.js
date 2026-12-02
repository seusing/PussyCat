// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('./dot-tools.js', () => ({ matchDotTool: vi.fn(), runDotTool: vi.fn() }));

const { matchDotTool, runDotTool } = await import('./dot-tools.js');
const { askDot, dotAnswer } = await import('./chat-helpers.js');

describe('点点的共用逻辑先看要不要爪爪自己查', () => {
    it('认得出的问题交给爪爪自己查,不打开点点页面;点点对话和 ask 拿到同样的结果', async () => {
        const tool = { kind: 'liked', count: 5, noteType: 'video' };
        const result = { answer: '你最近点赞的 1 个视频：', sourceTotal: '爪爪查了你的点赞', references: [], conversationId: 'c1', messageId: '', region: 'rednote' };
        matchDotTool.mockReturnValue(tool);
        runDotTool.mockResolvedValue(result);
        const page = { goto: vi.fn(), evaluate: vi.fn(), getCookies: vi.fn() };
        const emit = vi.fn();

        await expect(dotAnswer(page, { query: ' 我最近点赞的5个视频 ', conversation: 'c1' }, { emit })).resolves.toEqual(result);
        expect(matchDotTool).toHaveBeenLastCalledWith('我最近点赞的5个视频');
        // 另有要求时 dot-tools 经 ask 把读出的笔记交给点点
        expect(runDotTool).toHaveBeenLastCalledWith(page, tool, expect.objectContaining({ conversation: 'c1', question: '我最近点赞的5个视频', ask: expect.any(Function) }));
        expect(page.goto).not.toHaveBeenCalled();
        expect(page.evaluate).not.toHaveBeenCalled();

        await expect(askDot(page, { query: '我最近点赞的5个视频' }, { emit })).resolves.toEqual([{
            answer: '你最近点赞的 1 个视频：', source_total_text: '爪爪查了你的点赞', source_count: 0, conversation_id: 'c1', message_id: '',
        }]);
    });
});
