import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { extractSearchPage } from './search-parse.js';

// 结构取自 2026-12 的 YouTube 搜索结果页(ytInitialData),只留解析用到的字段。
const videoLockup = {
    contentId: 'n61ULEU7CO0',
    contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
    contentImage: { thumbnailViewModel: { overlays: [
        { thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text: '6:10:58' } }] } },
        {},
    ] } },
    metadata: { lockupMetadataViewModel: {
        title: { content: 'Best of lofi hip hop 2021 ✨ [beats to relax/study to]' },
        image: { decoratedAvatarViewModel: { avatar: { avatarViewModel: { image: { sources: [
            { url: 'https://yt3.ggpht.com/small=s88' },
        ] } } } } },
        metadata: { contentMetadataViewModel: { metadataRows: [
            {
                metadataParts: [
                    { avatarStack: { avatarStackViewModel: { text: { content: 'Lofi Girl' } } } },
                    { text: { content: '59M' } },
                    { text: { content: '4y ago' } },
                ],
                lockupContentMetadataRowExtension: { contentType: 'METADATA_ROW_CONTENT_TYPE_BYLINE' },
            },
            { isSpacerRow: true, lockupContentMetadataRowExtension: { contentType: 'METADATA_ROW_CONTENT_TYPE_SPACER' } },
            {
                metadataParts: [{ text: { content: 'Listen on Spotify, Apple music and more' } }],
                lockupContentMetadataRowExtension: { contentType: 'METADATA_ROW_CONTENT_TYPE_DESCRIPTION' },
            },
        ] } },
    } },
};

const searchPage = (...items) => ({
    contents: { twoColumnSearchResultsRenderer: { primaryContents: { sectionListRenderer: { contents: [
        { itemSectionRenderer: { contents: items } },
        { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'next-page' } } } },
    ] } } } },
});

const LOFI_ROW = {
    title: 'Best of lofi hip hop 2021 ✨ [beats to relax/study to]',
    channel: 'Lofi Girl',
    channel_avatar: 'https://yt3.ggpht.com/small=s88',
    video_id: 'n61ULEU7CO0',
    views: '59M',
    duration: '6:10:58',
    published: '4y ago',
    url: 'https://www.youtube.com/watch?v=n61ULEU7CO0',
};

describe('extractSearchPage', () => {
    it('reads videos from lockupViewModel, skipping the description row', () => {
        const page = extractSearchPage(searchPage({ lockupViewModel: videoLockup }), '');
        expect(page.entries).toEqual([['n61ULEU7CO0', LOFI_ROW]]);
        expect(page.nextCursor).toBe('next-page');
        expect(page.malformed).toBe(0);
    });

    it('reads a lockup whose channel has its own row', () => {
        const twoRows = structuredClone(videoLockup);
        twoRows.metadata.lockupMetadataViewModel.metadata.contentMetadataViewModel.metadataRows = [
            { metadataParts: [{ text: { content: 'Lofi Girl' } }] },
            { metadataParts: [{ text: { content: '59M views' } }, { text: { content: '4 years ago' } }] },
        ];
        const [[, row]] = extractSearchPage(searchPage({ lockupViewModel: twoRows }), 'video').entries;
        expect(row).toMatchObject({ channel: 'Lofi Girl', views: '59M views', published: '4 years ago' });
    });

    it('still reads videoRenderer, and leaves playlist lockups out of a plain search', () => {
        const page = extractSearchPage(searchPage(
            { videoRenderer: { videoId: 'abc', title: { runs: [{ text: 'Old layout' }] }, ownerText: { runs: [{ text: 'Chan' }] }, lengthText: { simpleText: '3:00' } } },
            { lockupViewModel: { contentId: 'PL1', contentType: 'LOCKUP_CONTENT_TYPE_PLAYLIST', metadata: { lockupMetadataViewModel: { title: { content: 'A playlist' } } } } },
        ), '');
        expect(page.entries.map(([id, row]) => [id, row.title, row.duration])).toEqual([['abc', 'Old layout', '3:00']]);
    });

    it('reads channels from lockupViewModel when searching for channels', () => {
        const channelLockup = {
            contentId: 'UCSJ4gkVC6NrvII8umztf0Ow',
            contentType: 'LOCKUP_CONTENT_TYPE_CHANNEL',
            contentImage: { decoratedAvatarViewModel: { avatar: { avatarViewModel: { image: { sources: [
                { url: 'https://yt3.ggpht.com/a=s88' }, { url: 'https://yt3.ggpht.com/a=s176' },
            ] } } } } },
            metadata: { lockupMetadataViewModel: {
                title: { content: 'Lofi Girl' },
                metadata: { contentMetadataViewModel: { metadataRows: [
                    { metadataParts: [{ text: { content: '@LofiGirl' } }, { text: { content: '15.8M subscribers' } }] },
                    { metadataParts: [{ text: { content: 'Lofi House is now available!' } }], lockupContentMetadataRowExtension: { contentType: 'METADATA_ROW_CONTENT_TYPE_DESCRIPTION' } },
                ] } },
            } },
            rendererContext: { commandContext: { onTap: { innertubeCommand: {
                commandMetadata: { webCommandMetadata: { url: '/@LofiGirl' } },
                browseEndpoint: { browseId: 'UCSJ4gkVC6NrvII8umztf0Ow', canonicalBaseUrl: '/@LofiGirl' },
            } } } },
        };
        expect(extractSearchPage(searchPage({ lockupViewModel: channelLockup }), 'channel').entries).toEqual([['UCSJ4gkVC6NrvII8umztf0Ow', {
            title: 'Lofi Girl',
            channel: '@LofiGirl',
            channel_avatar: 'https://yt3.ggpht.com/a=s176',
            video_id: '',
            views: '15.8M subscribers',
            duration: 'CHANNEL',
            published: '',
            url: 'https://www.youtube.com/@LofiGirl',
        }]]);
        expect(extractSearchPage(searchPage({ lockupViewModel: channelLockup }), '').entries).toEqual([]);
    });

    it('runs on its own once turned into source text, as search.js puts it into the page', () => {
        const page = runInNewContext(`(${extractSearchPage.toString()})(payload, '')`, { payload: searchPage({ lockupViewModel: videoLockup }) });
        expect(page.entries.map(([id]) => id)).toEqual(['n61ULEU7CO0']);
    });
});
