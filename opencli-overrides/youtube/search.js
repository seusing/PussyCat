/**
 * YouTube search via initial page state and authenticated InnerTube continuations.
 *
 * 爪爪版:OpenCLI 2.0.3 的 clis/youtube/search.js,只把结果解析换成 search-parse.js 的 extractSearchPage
 * (YouTube 搜索结果里的视频和频道改成了 lockupViewModel,上游只认 videoRenderer / channelRenderer,任何关键词都返回空)。
 */
import { cli, Strategy } from '@jackwener/opencli/registry';
import {
    ArgumentError,
    AuthRequiredError,
    CommandExecutionError,
    EmptyResultError,
    TimeoutError,
} from '@jackwener/opencli/errors';
import { readYoutubeSapisid, SAPISID_HASH_FN } from './utils.js';
import { extractSearchPage } from './search-parse.js';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const MAX_PAGES = 10;
const REQUEST_TIMEOUT_SECONDS = 15;

const TYPE_FILTERS = {
    shorts: 'EgIQCQ%3D%3D',
    video: 'EgIQAQ%3D%3D',
    channel: 'EgIQAg%3D%3D',
    playlist: 'EgIQAw%3D%3D',
};
const UPLOAD_FILTERS = {
    hour: 'EgIIAQ%3D%3D',
    today: 'EgIIAg%3D%3D',
    week: 'EgIIAw%3D%3D',
    month: 'EgIIBA%3D%3D',
    year: 'EgIIBQ%3D%3D',
};
const SORT_FILTERS = {
    relevance: '',
    date: 'CAI%3D',
    views: 'CAM%3D',
    rating: 'CAE%3D',
};

function normalizeChoice(value, choices, label) {
    const normalized = String(value || '').trim();
    if (normalized && !Object.hasOwn(choices, normalized)) {
        throw new ArgumentError(`youtube search ${label} must be one of: ${Object.keys(choices).join(', ')}`);
    }
    return normalized;
}

function normalizeLimit(value) {
    const limit = Number(value ?? DEFAULT_LIMIT);
    if (!Number.isInteger(limit) || limit <= 0) {
        throw new ArgumentError('youtube search limit must be a positive integer');
    }
    if (limit > MAX_LIMIT) {
        throw new ArgumentError(`youtube search limit must be <= ${MAX_LIMIT}`);
    }
    return limit;
}

cli({
    site: 'youtube',
    name: 'search',
    access: 'read',
    description: 'Search YouTube videos, Shorts, channels, and playlists',
    domain: 'www.youtube.com',
    strategy: Strategy.COOKIE,
    args: [
        { name: 'query', required: true, positional: true, help: 'Search query' },
        { name: 'limit', type: 'int', default: DEFAULT_LIMIT, help: 'Max results (max 50)' },
        { name: 'type', default: '', help: 'Filter type: shorts, video, channel, playlist' },
        { name: 'upload', default: '', help: 'Upload date: hour, today, week, month, year' },
        { name: 'sort', default: '', help: 'Sort by: relevance, date, views, rating' },
    ],
    columns: ['rank', 'title', 'channel', 'channel_avatar', 'video_id', 'views', 'duration', 'published', 'url'],
    func: async (page, kwargs) => {
        const query = String(kwargs.query || '').trim();
        if (!query) throw new ArgumentError('youtube search query cannot be empty');
        const limit = normalizeLimit(kwargs.limit);
        const resultType = normalizeChoice(kwargs.type, TYPE_FILTERS, 'type');
        const upload = normalizeChoice(kwargs.upload, UPLOAD_FILTERS, 'upload');
        const sort = normalizeChoice(kwargs.sort, SORT_FILTERS, 'sort');

        // YouTube accepts one sp parameter. Preserve the existing priority:
        // type > upload > sort.
        const sp = TYPE_FILTERS[resultType] || UPLOAD_FILTERS[upload] || SORT_FILTERS[sort] || '';
        let url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
        if (sp) url += `&sp=${sp}`;
        await page.goto(url);
        await page.wait(3);

        const sapisid = await readYoutubeSapisid(page);
        const result = await page.evaluate(`
      (async () => {
        ${SAPISID_HASH_FN}

        const limit = ${limit};
        const resultType = ${JSON.stringify(resultType)};
        const maxPages = ${MAX_PAGES};
        const requestTimeoutMs = ${REQUEST_TIMEOUT_SECONDS * 1000};
        const cfg = window.ytcfg?.data_ || {};
        const apiKey = cfg.INNERTUBE_API_KEY;
        const context = cfg.INNERTUBE_CONTEXT;
        const initialData = window.ytInitialData;
        if (!apiKey || !context || !initialData) {
          return { error: 'config', message: 'YouTube search bootstrap data not found' };
        }
        const signedIn = cfg.LOGGED_IN === true || window.ytcfg?.get?.('LOGGED_IN') === true;

        // 结果解析在 search-parse.js(视频、频道也认 lockupViewModel),整段函数原样放进页面
        const extractPage = (payload) => (${extractSearchPage.toString()})(payload, resultType);

        async function fetchContinuation(cursor) {
          let authHash = null;
          if (${JSON.stringify(sapisid)}) {
            authHash = await getSapisidHash(${JSON.stringify(sapisid)}, 'https://www.youtube.com');
          }
          if (signedIn && !authHash) {
            return { error: 'auth', message: 'Signed-in YouTube search session has no SAPISID cookie' };
          }
          const headers = { 'Content-Type': 'application/json' };
          if (authHash) {
            headers.Authorization = authHash;
            headers['X-Origin'] = 'https://www.youtube.com';
          }

          let response;
          try {
            response = await fetch('/youtubei/v1/search?key=' + encodeURIComponent(apiKey) + '&prettyPrint=false', {
              method: 'POST',
              credentials: 'include',
              signal: AbortSignal.timeout(requestTimeoutMs),
              headers,
              body: JSON.stringify({ context, continuation: cursor }),
            });
          } catch (error) {
            if (error?.name === 'AbortError' || error?.name === 'TimeoutError') return { error: 'timeout' };
            return { error: 'transport', message: String(error?.message || error) };
          }

          if (response.status === 401 || (response.status === 403 && signedIn)) {
            return { error: 'auth', message: 'YouTube search HTTP ' + response.status };
          }
          if (!response.ok) return { error: 'http', message: 'YouTube search HTTP ' + response.status };

          let payload;
          try {
            payload = await response.json();
          } catch (error) {
            return { error: 'json', message: String(error?.message || error) };
          }
          const upstreamStatus = payload?.error?.status || '';
          const upstreamCode = Number(payload?.error?.code || 0);
          if (upstreamCode === 401 || upstreamStatus === 'UNAUTHENTICATED') {
            return { error: 'auth', message: upstreamStatus || 'YouTube search authentication failed' };
          }
          if (payload?.error) {
            return { error: 'api', message: upstreamStatus || payload.error.message || 'YouTube search API error' };
          }
          if (signedIn && payload?.responseContext?.mainAppWebResponseContext?.loggedOut === true) {
            return { error: 'auth', message: 'YouTube search continuation response is logged out' };
          }
          return { payload };
        }

        const rows = [];
        const seenIds = new Set();
        const seenCursors = new Set();
        let pageData = extractPage(initialData);

        for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
          if (pageData.malformed > 0) {
            return { error: 'malformed', message: 'YouTube search returned malformed result rows' };
          }
          for (const [searchId, row] of pageData.entries) {
            if (seenIds.has(searchId)) continue;
            seenIds.add(searchId);
            rows.push({ rank: rows.length + 1, ...row });
            if (rows.length >= limit) return rows;
          }

          const cursor = pageData.nextCursor;
          if (!cursor) {
            if (rows.length > 0) return rows;
            return { error: 'empty', message: pageData.message || 'No YouTube search results found' };
          }
          if (seenCursors.has(cursor)) {
            return { error: 'repeated-cursor', message: 'YouTube search repeated a continuation cursor' };
          }
          seenCursors.add(cursor);
          const fetched = await fetchContinuation(cursor);
          if (fetched.error) return fetched;
          pageData = extractPage(fetched.payload);
        }

        return { error: 'page-cap', message: 'YouTube search pagination stopped before satisfying the requested limit' };
      })()
    `);

        if (Array.isArray(result)) return result;
        if (result?.error === 'auth') {
            throw new AuthRequiredError('www.youtube.com', result.message || 'Not logged in to YouTube');
        }
        if (result?.error === 'timeout') {
            throw new TimeoutError('YouTube search request', REQUEST_TIMEOUT_SECONDS);
        }
        if (result?.error === 'empty') {
            throw new EmptyResultError('youtube search', result.message || 'No YouTube search results found');
        }
        throw new CommandExecutionError(result?.message || 'Failed to search YouTube');
    },
});
