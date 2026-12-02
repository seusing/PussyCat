import { cli, Strategy } from '@jackwener/opencli/registry';
import { MAX_TIMEOUT_SECONDS, STOP_JS, askDot, evaluateIn } from './chat-helpers.js';

// 爪爪原生的点点对话命令(chat / stop);问点点的逻辑在 chat-helpers.js,「问小红书点点」(xiaohongshu ask)也用它。
export * from './chat-helpers.js';

export const command = cli({
    site: 'xiaohongshu-dot',
    name: 'chat',
    access: 'write',
    description: 'Ask Xiaohongshu 点点 in its web chat and stream the answer',
    domain: 'www.xiaohongshu.com',
    strategy: Strategy.COOKIE,
    browser: true,
    navigateBefore: false,
    siteSession: 'persistent',
    args: [
        { name: 'query', type: 'str', required: true, positional: true, help: 'Question for 点点' },
        { name: 'conversation', type: 'string', required: false, help: 'Conversation id to continue; empty starts a new one' },
        // 声明 timeout,opencli 才按它给整条命令计时;不声明就落到全局 60s
        { name: 'timeout', type: 'int', default: MAX_TIMEOUT_SECONDS, required: false, help: 'Seconds to wait for the answer (max 180)' },
    ],
    columns: ['answer', 'source_total_text', 'source_count', 'conversation_id', 'message_id'],
    func: async (page, kwargs) => askDot(page, kwargs ?? {}),
});

// 停止生成:调点点自己的停止。access 记成 read 只是为了不被正在运行的 chat 的写租约挡住
// (opencli 只给写命令加同站租约);它对点点的实际影响在爪爪的策略审定记录里如实申报。
export const stopCommand = cli({
    site: 'xiaohongshu-dot',
    name: 'stop',
    access: 'read',
    description: 'Stop the answer 点点 is generating in the chat tab',
    domain: 'www.xiaohongshu.com',
    strategy: Strategy.COOKIE,
    browser: true,
    navigateBefore: false,
    siteSession: 'persistent',
    args: [],
    columns: ['stopped'],
    func: async (page) => {
        const result = await evaluateIn(page, STOP_JS).catch(() => null);
        return [{ stopped: !!result?.stopped }];
    },
});
