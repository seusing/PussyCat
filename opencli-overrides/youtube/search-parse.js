/**
 * 从 YouTube 搜索结果(首屏 ytInitialData 或翻页接口返回)里取出结果行。
 *
 * 上游只认 videoRenderer / channelRenderer;YouTube 现在把搜索结果里的视频和频道换成了 lockupViewModel
 * (contentType = LOCKUP_CONTENT_TYPE_VIDEO / LOCKUP_CONTENT_TYPE_CHANNEL),于是任何关键词都返回空。这里两种都认。
 *
 * 这个函数会被 search.js 用 toString() 原样放进页面里执行,所以必须自给自足:
 * 不引用外面的变量或 import,用到的小函数都写在里面。
 */
export function extractSearchPage(payload, resultType) {
    function readText(value) {
        if (!value) return '';
        if (typeof value.content === 'string') return value.content;
        if (typeof value.simpleText === 'string') return value.simpleText;
        if (Array.isArray(value.runs)) return value.runs.map((run) => run?.text || '').join('');
        return '';
    }

    function absoluteUrl(path) {
        if (!path) return '';
        return path.startsWith('http') ? path : 'https://www.youtube.com' + path;
    }

    // Channel avatar: thumbnails/sources are smallest-first, so take the last one.
    function readAvatar(node, isChannel = false) {
        const thumbnails = node?.channelThumbnailSupportedRenderers
            ?.channelThumbnailWithLinkRenderer?.thumbnail?.thumbnails
            || (isChannel ? node?.thumbnail?.thumbnails : undefined)
            || [];
        return thumbnails[thumbnails.length - 1]?.url || '';
    }

    function fromVideo(video) {
        const path = video?.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url
            || (video?.videoId ? '/watch?v=' + video.videoId : '');
        return [video?.videoId || '', {
            title: readText(video?.title),
            channel: readText(video?.ownerText) || readText(video?.shortBylineText),
            channel_avatar: readAvatar(video),
            video_id: video?.videoId || '',
            views: readText(video?.viewCountText) || readText(video?.shortViewCountText),
            duration: readText(video?.lengthText) || 'LIVE',
            published: readText(video?.publishedTimeText),
            url: absoluteUrl(path),
        }];
    }

    // 视频的 lockup:频道、播放量、发布时间在署名行里依次排开(有的版本频道单占一行),
    // 时长是缩略图右下角的角标。描述行和空行跳过。
    function fromVideoLockup(lockup) {
        const metadata = lockup?.metadata?.lockupMetadataViewModel;
        const videoId = lockup?.contentId || '';
        const parts = (metadata?.metadata?.contentMetadataViewModel?.metadataRows || [])
            .filter((row) => !row?.isSpacerRow
                && row?.lockupContentMetadataRowExtension?.contentType !== 'METADATA_ROW_CONTENT_TYPE_DESCRIPTION')
            .flatMap((row) => row?.metadataParts || [])
            .map((part) => readText(part?.text) || readText(part?.avatarStack?.avatarStackViewModel?.text))
            .filter(Boolean);
        const badges = (lockup?.contentImage?.thumbnailViewModel?.overlays || []).flatMap((overlay) => [
            ...(overlay?.thumbnailBottomOverlayViewModel?.badges || []),
            ...(overlay?.thumbnailOverlayBadgeViewModel?.thumbnailBadges || []),
        ]);
        return [videoId, {
            title: readText(metadata?.title),
            channel: parts[0] || '',
            channel_avatar: metadata?.image?.decoratedAvatarViewModel?.avatar
                ?.avatarViewModel?.image?.sources?.slice(-1)?.[0]?.url || '',
            video_id: videoId,
            views: parts[1] || '',
            duration: badges.map((badge) => badge?.thumbnailBadgeViewModel?.text).find(Boolean) || '',
            published: parts[2] || '',
            url: videoId ? 'https://www.youtube.com/watch?v=' + videoId : '',
        }];
    }

    function fromLegacyShort(reel) {
        return [reel?.videoId || '', {
            title: readText(reel?.headline),
            channel: readText(reel?.navigationEndpoint?.reelWatchEndpoint?.overlay?.reelPlayerOverlayRenderer
                ?.reelPlayerHeaderSupportedRenderers?.reelPlayerHeaderRenderer?.channelTitleText),
            channel_avatar: readAvatar(reel),
            video_id: reel?.videoId || '',
            views: readText(reel?.viewCountText),
            duration: 'SHORT',
            published: readText(reel?.publishedTimeText),
            url: reel?.videoId ? 'https://www.youtube.com/shorts/' + reel.videoId : '',
        }];
    }

    function fromShortLockup(short) {
        const command = short?.onTap?.innertubeCommand;
        const videoId = command?.reelWatchEndpoint?.videoId
            || short?.inlinePlayerData?.onVisible?.innertubeCommand?.watchEndpoint?.videoId
            || '';
        const path = command?.commandMetadata?.webCommandMetadata?.url
            || (videoId ? '/shorts/' + videoId : '');
        return [videoId, {
            title: readText(short?.overlayMetadata?.primaryText),
            channel: '',
            channel_avatar: '',
            video_id: videoId,
            views: readText(short?.overlayMetadata?.secondaryText),
            duration: 'SHORT',
            published: '',
            url: absoluteUrl(path),
        }];
    }

    function fromChannel(channel) {
        const path = channel?.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url
            || channel?.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl
            || (channel?.channelId ? '/channel/' + channel.channelId : '');
        const handleCandidate = readText(channel?.subscriberCountText);
        return [channel?.channelId || channel?.navigationEndpoint?.browseEndpoint?.browseId || '', {
            title: readText(channel?.title),
            channel: handleCandidate.startsWith('@') ? handleCandidate : '',
            channel_avatar: readAvatar(channel, true),
            video_id: '',
            views: readText(channel?.videoCountText) || (!handleCandidate.startsWith('@') ? handleCandidate : ''),
            duration: 'CHANNEL',
            published: '',
            url: absoluteUrl(path),
        }];
    }

    // 频道的 lockup:第一行是 @handle 和订阅数,点开去频道页
    function fromChannelLockup(lockup) {
        const metadata = lockup?.metadata?.lockupMetadataViewModel;
        const parts = (metadata?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts || [])
            .map((part) => readText(part?.text))
            .filter(Boolean);
        const handle = parts.find((part) => part.startsWith('@')) || '';
        const command = lockup?.rendererContext?.commandContext?.onTap?.innertubeCommand;
        const path = command?.commandMetadata?.webCommandMetadata?.url
            || command?.browseEndpoint?.canonicalBaseUrl
            || (lockup?.contentId ? '/channel/' + lockup.contentId : '');
        return [lockup?.contentId || '', {
            title: readText(metadata?.title),
            channel: handle,
            channel_avatar: lockup?.contentImage?.decoratedAvatarViewModel?.avatar
                ?.avatarViewModel?.image?.sources?.slice(-1)?.[0]?.url || '',
            video_id: '',
            views: parts.find((part) => part !== handle) || '',
            duration: 'CHANNEL',
            published: '',
            url: absoluteUrl(path),
        }];
    }

    function fromPlaylist(playlist) {
        const playlistId = playlist?.playlistId || playlist?.navigationEndpoint?.watchEndpoint?.playlistId || '';
        return [playlistId, {
            title: readText(playlist?.title),
            channel: readText(playlist?.shortBylineText) || readText(playlist?.longBylineText),
            channel_avatar: '',
            video_id: '',
            views: readText(playlist?.videoCountText),
            duration: 'PLAYLIST',
            published: '',
            url: playlistId ? 'https://www.youtube.com/playlist?list=' + playlistId : '',
        }];
    }

    function fromPlaylistLockup(lockup) {
        const metadata = lockup?.metadata?.lockupMetadataViewModel;
        const parts = (metadata?.metadata?.contentMetadataViewModel?.metadataRows || [])
            .flatMap((row) => (row.metadataParts || []).map((part) => readText(part?.text)).filter(Boolean));
        const playlistId = lockup?.contentId || '';
        return [playlistId, {
            title: readText(metadata?.title),
            channel: parts[0] || '',
            channel_avatar: metadata?.image?.decoratedAvatarViewModel?.avatar
                ?.avatarViewModel?.image?.sources?.slice(-1)?.[0]?.url || '',
            video_id: '',
            views: '',
            duration: 'PLAYLIST',
            published: '',
            url: playlistId ? 'https://www.youtube.com/playlist?list=' + playlistId : '',
        }];
    }

    const entries = [];
    const pageIds = new Set();
    const cursors = [];
    const messages = [];
    let malformed = 0;

    function push(entry) {
        const [searchId, row] = entry || [];
        if (!searchId) return;
        if (!row?.title || !row?.url) {
            malformed += 1;
            return;
        }
        if (pageIds.has(searchId)) return;
        pageIds.add(searchId);
        entries.push([searchId, row]);
    }

    function visit(value) {
        if (!value || typeof value !== 'object') return;
        if (!resultType || resultType === 'video') {
            if (value.videoRenderer?.videoId) push(fromVideo(value.videoRenderer));
            if (value.lockupViewModel?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO') push(fromVideoLockup(value.lockupViewModel));
        } else if (resultType === 'shorts') {
            if (value.reelItemRenderer?.videoId) push(fromLegacyShort(value.reelItemRenderer));
            if (value.shortsLockupViewModel) push(fromShortLockup(value.shortsLockupViewModel));
        } else if (resultType === 'channel') {
            if (value.channelRenderer) push(fromChannel(value.channelRenderer));
            if (value.lockupViewModel?.contentType === 'LOCKUP_CONTENT_TYPE_CHANNEL') push(fromChannelLockup(value.lockupViewModel));
        } else if (resultType === 'playlist') {
            if (value.playlistRenderer) push(fromPlaylist(value.playlistRenderer));
            if (value.lockupViewModel?.contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST') {
                push(fromPlaylistLockup(value.lockupViewModel));
            }
        }

        const cursor = value.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
        if (cursor) cursors.push(cursor);
        const message = readText(value.messageRenderer?.text);
        if (message) messages.push(message);
        for (const child of Object.values(value)) visit(child);
    }

    visit(payload);
    return {
        entries,
        nextCursor: cursors[cursors.length - 1] || null,
        message: messages[0] || '',
        malformed,
    };
}
