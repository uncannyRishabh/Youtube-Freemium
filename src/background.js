import { saveObject, getFromStorage, isEmpty, getVideoID, queryBuilder, getDefaultUserPrefs, fuzzyProfanityDictionary, findLyricsfromSources, searchLrclibRecords, searchA2ZRecords, fetchLrclibRecordById, parseLyricsfileYaml, normalizeWordSyncLyrics, searchMemoryCache } from './utils.js';
import { YT_SELECTORS, YTF_SELECTORS, YTM_SELECTORS } from './ytf-constants.js';

(() => {

    // Per-tab isolated state management to prevent multi-tab concurrency issues
    const tabSessions = new Map();

    function getTabSession(tabId) {
        if (!tabSessions.has(tabId)) {
            tabSessions.set(tabId, {
                tabId,
                platform: 'youtube', // 'youtube' | 'ytmusic'
                uid: '',
                tabTitle: undefined,
                reqUrl: '',
                complete: false,
                process: false,
                navigation: false,
                abortController: null
            });
        }
        return tabSessions.get(tabId);
    }

    function resetTabSearch(tabId, reason = 'New search initiated') {
        const session = getTabSession(tabId);
        if (session.abortController) {
            session.abortController.abort(reason);
        }
        session.abortController = new AbortController();
        return session.abortController.signal;
    }

    // Retain global tabList for preferences broadcasting
    let globalTabList = [];

    const ONINSTALL_REASON_INSTALL = 'install';
    const ONINSTALL_REASON_UPDATE = 'update';
    const YOUTUBE_URL = "youtube.com";
    const YOUTUBE_WATCH_URL = YOUTUBE_URL + "/watch";
    const YTMUSIC_URL = "music.youtube.com";
    const CHANGE_INFO_STATUS_LOADING = 'loading';
    const CHANGE_INFO_STATUS_COMPLETE = 'complete';
    const TRANSITION_FORWARD_BACK = 'forward_back';

    /**
     * Clamps font size to a valid range [14px, 36px] with a fallback.
     */
    function normalizeFontSize(rawSize, defaultPx = 24) {
        const parsed = parseFloat(rawSize);
        const clamped = (!isNaN(parsed) ? Math.min(Math.max(parsed, 14), 36) : defaultPx);
        return Math.round(clamped) + 'px';
    }

    /**
     * Parses an offset value to a finite float, or returns the fallback.
     */
    function parseOffset(offsetVal, fallback = 0.0) {
        const num = parseFloat(offsetVal);
        return (!isNaN(num) && isFinite(num)) ? num : fallback;
    }

    /**
     * Constructs a unified display title combining track title and artist name.
     */
    function buildDisplayTitle(title, artist) {
        if (!title) return '';
        if (artist && !title.includes(' - ') && !title.toLowerCase().includes(artist.toLowerCase())) {
            return `${title} - ${artist}`;
        }
        return title;
    }

    /**
     * Handles extension installation/update events
     */
    chrome.runtime.onInstalled.addListener(function (details) {
        if (details.reason == ONINSTALL_REASON_INSTALL) {
            reloadRelevantTabs();
        } else if (details.reason == ONINSTALL_REASON_UPDATE) {
            console.log("Goated extension just got updated");
            chrome.action.setBadgeText({ text: ' ' });
            chrome.action.setBadgeBackgroundColor({ color: '#ffffffff' });
            reloadRelevantTabs();
        }
    });

    function reloadRelevantTabs() {
        chrome.tabs.query({ url: ["*://*.youtube.com/watch?*", "*://music.youtube.com/*"] }, function (tabs) {
            tabs.forEach(tab => {
                var tabId = tab.id;
                chrome.scripting.executeScript({
                    target: { tabId },
                    function: () => {
                        window.location.reload();
                    }
                }).catch(() => {});
            });
        });
    }

    /**
     * Handles tab updates
     */
    chrome.tabs.onUpdated.addListener(function (tabId, changeInfo, tabInfo) {
        if (tabInfo.url && (tabInfo.url.includes(YOUTUBE_WATCH_URL) || tabInfo.url.includes(YTMUSIC_URL))) {
            const session = getTabSession(tabId);
            session.platform = tabInfo.url.includes(YTMUSIC_URL) ? 'ytmusic' : 'youtube';

            if (changeInfo.status && changeInfo.status === CHANGE_INFO_STATUS_LOADING) {
                session.complete = false;
                session.navigation = false;
            }
            if (changeInfo.status && changeInfo.status === CHANGE_INFO_STATUS_COMPLETE) {
                if (session.navigation) {
                    session.navigation = false;
                    session.tabTitle = tabInfo.title;
                    session.uid = getVideoID(tabInfo.url);
                    main(tabInfo.url, tabId);
                }
            }
            if (changeInfo.title) {
                const newUid = getVideoID(tabInfo.url);
                // Ignore title updates caused by play/pause toggles if song UID hasn't changed
                if (newUid && newUid !== session.uid) {
                    session.tabTitle = tabInfo.title;
                    session.uid = newUid;
                    main(tabInfo.url, tabId);
                }
            }
        }
    });

    /**
     * Handles YouTube forward and backward navigation
     */
    chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
        if (details.url && (details.url.includes(YOUTUBE_WATCH_URL) || details.url.includes(YTMUSIC_URL))) {
            const session = getTabSession(details.tabId);
            session.platform = details.url.includes(YTMUSIC_URL) ? 'ytmusic' : 'youtube';
            chrome.tabs.get(details.tabId, function (tab) {
                if (tab && tab.title && tab.title !== 'Youtube' && tab.title !== 'YouTube Music') {
                    session.tabTitle = tab.title;
                }
            });
            if (details.frameId === 0 && session.process !== true) {
                session.complete = true;
            }
            if (details.transitionQualifiers && details.transitionQualifiers.includes(TRANSITION_FORWARD_BACK)) {
                session.navigation = true;
            }
        }
    });

    /**
     * Handles tab closure
     */
    chrome.tabs.onRemoved.addListener((tabId) => {
        const session = tabSessions.get(tabId);
        if (session?.abortController) {
            session.abortController.abort('Tab closed');
        }
        tabSessions.delete(tabId);
        globalTabList = globalTabList.filter(id => id !== tabId);
    });

    /**
     * Handles messages from content scripts
     */
    chrome.runtime.onMessage.addListener((obj, sender, sendResponse) => {
        const { type, val, action } = obj;

        if (action === 'clearUpdateBadge') {
            chrome.action.setBadgeText({ text: '' });
        }

        switch (type) {
            case 'YOUTUBE_NAVIGATE_START': {
                const targetTabId = sender.tab?.id;
                if (targetTabId) {
                    const session = getTabSession(targetTabId);
                    if (session.abortController) {
                        session.abortController.abort('Navigation started');
                    }
                    session.uid = null;
                }
                break;
            }
            case 'YOUTUBE_PAGE_DATA_UPDATED': {
                const targetUrl = obj.url || sender.tab?.url;
                const targetTabId = sender.tab?.id;
                if (targetUrl && targetTabId && targetUrl.includes(YOUTUBE_WATCH_URL)) {
                    const session = getTabSession(targetTabId);
                    session.platform = 'youtube';
                    session.tabTitle = sender.tab?.title;
                    session.uid = obj.uid || getVideoID(targetUrl);
                    main(targetUrl, targetTabId, {
                        platform: 'youtube',
                        isMusic: obj.isMusic,
                        title: obj.title,
                        channel: obj.channel
                    });
                }
                break;
            }
            case 'YTMUSIC_PAGE_DATA_UPDATED': {
                const targetUrl = obj.url || sender.tab?.url;
                const targetTabId = sender.tab?.id;
                if (targetUrl && targetTabId) {
                    const session = getTabSession(targetTabId);
                    session.platform = 'ytmusic';
                    session.tabTitle = sender.tab?.title;
                    session.uid = obj.uid || getVideoID(targetUrl);
                    main(targetUrl, targetTabId, {
                        platform: 'ytmusic',
                        isMusic: true,
                        title: obj.title,
                        channel: obj.channel
                    });
                }
                break;
            }
            case 'SEARCH_LRCLIB': {
                const query = val || obj.query;
                const tabId = sender.tab?.id;

                const cached = searchMemoryCache.get(query);
                if (cached) {
                    sendResponse({ success: true, rateLimited: false, results: cached, fromCache: true });
                    return true;
                }

                Promise.allSettled([
                    searchLrclibRecords(query),
                    searchA2ZRecords(tabId, query)
                ]).then(([lrcOut, a2zOut]) => {
                    const lrcRes = lrcOut.status === 'fulfilled' ? lrcOut.value : null;
                    const a2zResults = (a2zOut.status === 'fulfilled' && Array.isArray(a2zOut.value)) ? a2zOut.value : [];
                    const lrcResults = Array.isArray(lrcRes) ? lrcRes : (lrcRes?.results || []);
                    const combined = [...lrcResults, ...a2zResults];

                    if (lrcRes && lrcRes.rateLimited && combined.length === 0) {
                        sendResponse({ success: false, rateLimited: true, retryAfter: lrcRes.retryAfter, results: [] });
                    } else {
                        // Cache search results in memory for the duration of a song (4 min / 240s)
                        searchMemoryCache.set(query, combined, 240000);
                        sendResponse({ success: true, rateLimited: false, results: combined });
                    }
                }).catch((err) => {
                    const isRateLimited = err?.status === 429 || err?.message === 'Too Many Requests';
                    sendResponse({ success: false, rateLimited: isRateLimited, retryAfter: err?.retryAfter, error: err.message, results: [] });
                });
                return true;
            }
            case 'FETCH_LRCLIB_RECORD': {
                const recordId = val || obj.id;
                fetchLrclibRecordById(recordId).then((record) => {
                    if (record && record.rateLimited) {
                        sendResponse({ success: false, rateLimited: true, retryAfter: record.retryAfter });
                    } else {
                        sendResponse({ success: true, record });
                    }
                }).catch((err) => {
                    sendResponse({ success: false, error: err.message });
                });
                return true;
            }
            case 'GET_MAIN_WORLD_ALBUM_ART': {
                const targetTabId = sender.tab?.id;
                const targetUid = obj.uid || getVideoID(sender.tab?.url || '');
                if (targetTabId) {
                    getMainWorldAlbumArt(targetTabId, targetUid).then((url) => {
                        sendResponse({ url: url || '' });
                    }).catch(() => {
                        sendResponse({ url: '' });
                    });
                    return true;
                }
                sendResponse({ url: '' });
                break;
            }
            case 'SAVE_SELECTED_LYRICS': {
                const targetUid = obj.uid;
                const data = obj.data || {};
                if (targetUid) {
                    saveObject(targetUid, {
                        ...data,
                        userSelected: true,
                        message: 'OK',
                        lastAccessed: Date.now()
                    }).then(() => {
                        sendResponse({ success: true });
                    }).catch((err) => {
                        sendResponse({ success: false, error: err.message });
                    });
                    return true;
                }
                sendResponse({ success: false, error: 'No UID provided' });
                break;
            }
            case 'SAVE_OFFSET': {
                const targetUid = obj.uid;
                const newOffset = parseOffset(obj.offset !== undefined ? obj.offset : val, NaN);
                if (targetUid && !isNaN(newOffset)) {
                    saveObject(targetUid, { offset: newOffset }).then(() => {
                        sendResponse({ success: true, offset: newOffset });
                    }).catch((err) => {
                        sendResponse({ success: false, error: err.message });
                    });
                    return true;
                }
                sendResponse({ success: false, error: 'Invalid UID or offset' });
                break;
            }
            case 'SAVE_FONT_SIZE': {
                const rawSize = val || obj.fontSize;
                if (rawSize) {
                    const clampedSize = normalizeFontSize(rawSize);
                    saveObject('yt-userPrefs', { fontSize: clampedSize }).then(() => {
                        sendResponse({ success: true, fontSize: clampedSize });
                    }).catch((err) => {
                        sendResponse({ success: false, error: err.message });
                    });
                    return true;
                }
                sendResponse({ success: false, error: 'No font size provided' });
                break;
            }
            case 'PROFANITY_TOGGLE': {
                globalTabList.forEach(async (tabId) => {
                    toggleProfanityFilter(tabId, JSON.parse(val));
                });
                break;
            }
            case 'KILL_SHORTS': {
                saveObject('yt-userPrefs', { 'kill_shorts': val });
                chrome.tabs.query({ url: "*://*.youtube.com/*" }, function (tabs) {
                    tabs.forEach(tab => {
                        killShort(tab.id, val).catch(() => {});
                    });
                });
                break;
            }
            case 'SKIP_AD':
            case 'SLEEP_TIMER':
            case 'NEW_UI':
                break;
            default:
                console.warn('Unknown message type:', type);
        }
    });

    /**
     * Main processing function for YouTube / YouTube Music page changes
     */
    async function main(url, tabId, preloadedMetadata = null) {
        const session = getTabSession(tabId);
        session.process = true;
        session.reqUrl = url;
        const targetUid = getVideoID(url) || preloadedMetadata?.uid;
        session.uid = targetUid;
        session.platform = preloadedMetadata?.platform || (url.includes('music.youtube.com') ? 'ytmusic' : 'youtube');

        if (!globalTabList.includes(tabId)) {
            globalTabList.push(tabId);
        }

        try {
            await runInContext(url, tabId, preloadedMetadata);
        } catch (error) {
            console.log(error);
        }
    }

    /**
     * Waits until the active watch page DOM inside the tab matches the target video ID
     * and has rendered its primary metadata, using reactive MutationObserver (push-based, no polling).
     */
    async function waitForWatchPageReady(tabId, uid, maxWaitMs = 3000, platform = 'youtube') {
        try {
            const results = await chrome.scripting.executeScript({
                target: { tabId },
                function: (expectedUid, timeout, YT_SEL, YTM_SEL, currentPlatform) => {
                    return new Promise((resolve) => {
                        const isYtMusic = currentPlatform === 'ytmusic' || window.location.hostname.includes('music.youtube');

                        const checkImmediate = () => {
                            const currentUrl = window.location.href;
                            if (isYtMusic) {
                                const moviePlayer = document.getElementById('movie_player');
                                const mpData = moviePlayer?.getVideoData ? moviePlayer.getVideoData() : null;
                                if (expectedUid && mpData?.video_id && mpData.video_id !== expectedUid) {
                                    return false; // Still on previous track!
                                }
                                const bar = document.querySelector(YTM_SEL.PLAYER_BAR.ROOT);
                                const titleEl = bar?.querySelector(YTM_SEL.PLAYER_BAR.TITLE);
                                const titleText = mpData?.title || titleEl?.getAttribute('title') || titleEl?.textContent?.trim();
                                return Boolean(titleText && titleText.length > 0 && (!expectedUid || !mpData?.video_id || mpData.video_id === expectedUid));
                            }

                            if (!currentUrl.includes(expectedUid)) {
                                return false;
                            }

                            const watchFlexy = document.querySelector('ytd-watch-flexy:not([hidden])');
                            const domUid = watchFlexy?.getAttribute('video-id');

                            if (watchFlexy && domUid === expectedUid) {
                                const titleEl = watchFlexy.querySelector(YT_SEL.METADATA.FALLBACK_TITLE);
                                const titleText = titleEl?.textContent?.trim();
                                if (titleText && titleText.length > 0) {
                                    return true;
                                }
                            }
                            return false;
                        };

                        if (checkImmediate()) {
                            resolve(true);
                            return;
                        }

                        let finished = false;
                        let timer = null;
                        let observer = null;

                        const cleanup = (result) => {
                            if (finished) return;
                            finished = true;
                            if (timer) clearTimeout(timer);
                            if (observer) observer.disconnect();
                            window.removeEventListener('yt-page-data-updated', onPageData);
                            window.removeEventListener('yt-navigate-finish', onPageData);
                            resolve(result);
                        };

                        const onPageData = () => {
                            if (checkImmediate()) cleanup(true);
                        };
                        window.addEventListener('yt-page-data-updated', onPageData);
                        window.addEventListener('yt-navigate-finish', onPageData);

                        observer = new MutationObserver(() => {
                            if (checkImmediate()) cleanup(true);
                        });

                        const target = isYtMusic
                            ? (document.querySelector(YTM_SEL.PLAYER_BAR.ROOT) || document.body)
                            : (document.querySelector('ytd-page-manager') || document.querySelector('ytd-app') || document.body);

                        if (target) {
                            observer.observe(target, {
                                attributes: true,
                                childList: true,
                                subtree: true
                            });
                        }

                        // Single fallback timeout to prevent dangling listeners
                        timer = setTimeout(() => {
                            cleanup(checkImmediate());
                        }, timeout);
                    });
                },
                args: [uid, maxWaitMs, YT_SELECTORS, YTM_SELECTORS, platform]
            });
            return Boolean(results && results[0]?.result);
        } catch (e) {
            console.warn('waitForWatchPageReady error:', e);
            return false;
        }
    }

    /**
     * Injects the 'Searching lyrics...' UI placeholder into Freemium's container.
     */
    async function injectSearchingState(tabId, displayTitle, platform = 'youtube', uid = null) {
        return chrome.scripting.executeScript({
            target: { tabId },
            function: (searchTitle, targetUid, YT_SEL, YTF_SEL, YTM_SEL, currentPlatform) => {
                const isYtMusic = currentPlatform === 'ytmusic' || window.location.hostname.includes('music.youtube');

                var container = document.querySelector(YTF_SEL.CONTAINER.CLASS);
                if (!container) return;

                // Guard: Do not tear down if container is already rendered for this UID
                if (targetUid && (container._currentUid === targetUid || container.getAttribute('data-uid') === targetUid)) {
                    if (container.querySelector(YTF_SEL.CONTAINER.LYRIC_CONTAINER)) {
                        return;
                    }
                }

                container.removeAttribute('data-uid');
                container._currentUid = null;
                container.style.removeProperty('--yf-bubble-1');
                container.style.removeProperty('--yf-bubble-2');
                container.style.removeProperty('--yf-bubble-3');

                var npt = container.querySelector(YTF_SEL.HEADER.NOW_PLAYING_INPUT);
                if (npt) {
                    npt.value = searchTitle || '';
                    npt.placeholder = 'song - artist';
                    npt.setAttribute('data-current-title', searchTitle || '');
                }

                var progressbar = container.querySelector(YTF_SEL.HEADER.PROGRESS_BAR);
                if (progressbar) {
                    progressbar.classList.remove("no-animate");
                    progressbar.classList.add("pure-material-progress-linear");
                    progressbar.style.visibility = "visible";
                    progressbar.style.opacity = "1";
                }

                var searchingDiv = document.createElement('div');
                searchingDiv.id = 'searchingDiv';
                searchingDiv.className = 'not-found';
                var searchingSpinner = document.createElement('div');
                searchingSpinner.className = 'yf-search-spinner';
                var searchingText = document.createElement('span');
                searchingText.className = 'not-found-title';
                searchingText.textContent = 'Searching lyrics...';
                searchingDiv.appendChild(searchingSpinner);
                searchingDiv.appendChild(searchingText);

                var existingContent = container.querySelector(YTF_SEL.CONTAINER.SWAP_TARGETS);
                if (existingContent) {
                    container.replaceChild(searchingDiv, existingContent);
                } else {
                    container.appendChild(searchingDiv);
                }
            },
            args: [displayTitle, uid, YT_SELECTORS, YTF_SELECTORS, YTM_SELECTORS, platform]
        });
    }

    const runInContext = async (url, tabId, preloadedMetadata = null) => {
        const session = getTabSession(tabId);
        var uid = getVideoID(url) || preloadedMetadata?.uid;
        if (!uid) return;

        const platform = preloadedMetadata?.platform || (url.includes('music.youtube.com') ? 'ytmusic' : 'youtube');
        session.platform = platform;
        session.uid = uid;

        const searchSignal = resetTabSearch(tabId, 'New search initiated');

        let metadata = preloadedMetadata;
        if (!metadata || metadata.isMusic === undefined) {
            // Push-based observer wait until DOM is ready for the target UID
            const isReady = await waitForWatchPageReady(tabId, uid, 3000, platform);
            if (!isReady || searchSignal.aborted || session.uid !== uid) {
                return;
            }
            if (platform === 'ytmusic') {
                metadata = await getYouTubeMusicMetadata(tabId, uid);
            } else {
                metadata = await getVideoMusicMetadata(tabId, uid);
            }
        }

        if (searchSignal.aborted || session.uid !== uid) {
            return;
        }

        const isMusic = platform === 'ytmusic' ? true : Boolean(metadata.isMusic);
        const val = metadata.title || metadata.val || '';
        const channel = metadata.channel || '';

        var obj = await getFromStorage(uid);
        var prefs = await getFromStorage('yt-userPrefs');
        var profanityCheck = prefs['yt-userPrefs']?.profanity ?? true;
        var savedFontSize = normalizeFontSize(prefs['yt-userPrefs']?.fontSize);
        let lyrics = '';
        let message = 'NOK';
        let title = '';
        let source = '';
        let synced = false;
        let offset = 0.0;
        let isRateLimited = false;
        let rateLimitRetryAfter = 0;
        var skipAdsState = '';

        if (skipAdsState == 'FULL') {
            injectClickValidator(tabId);
        }

        if (isMusic) {
            let displayTitle = buildDisplayTitle(val, channel);
            const hasUserSelection = !isEmpty(obj) && obj[uid]?.userSelected === true && obj[uid]?.message === 'OK';

            if (!hasUserSelection && ((!isEmpty(obj) && obj[uid]?.title && obj[uid]?.title != val && obj[uid]?.title != displayTitle) || (isEmpty(obj) && val))) {
                await injectSearchingState(tabId, displayTitle, platform, uid);

                // Local cache miss for this video: search external lyric providers directly
                let result = await findLyricsfromSources(tabId, "", val, channel, searchSignal);
                if (searchSignal.aborted || session.uid !== uid) {
                    return;
                }

                    let resultObject = JSON.parse(result[0]?.result || '{}');
                    const existingSavedOffset = (obj && obj[uid] && obj[uid].offset !== undefined && obj[uid].offset !== null)
                        ? parseOffset(obj[uid].offset, null)
                        : null;

                    if (!resultObject || resultObject.message === 'NOK') {
                        lyrics = '';
                        message = 'NOK';
                        offset = existingSavedOffset !== null ? existingSavedOffset : 0.0;
                        if (resultObject?.rateLimited || resultObject?.statusCode === 503) {
                            isRateLimited = true;
                            rateLimitRetryAfter = resultObject.retryAfter || 1;
                        }
                    } else {
                        lyrics = normalizeWordSyncLyrics(resultObject.lyrics || '');
                        message = resultObject.message || '';
                        source = resultObject.source || '';
                        synced = resultObject.synced ?? synced;
                        offset = existingSavedOffset !== null
                            ? existingSavedOffset
                            : parseOffset(resultObject.offset, 0.0);
                    }
                    var timeCreated = Date.now();
                    title = displayTitle || val;

                    if (message === 'OK' && lyrics && lyrics.length > 0 && !searchSignal.aborted && session.uid === uid) {
                        saveObject(uid, { lyrics, message, scroll: 0, timeCreated, lastAccessed: timeCreated, title, channel, artist: channel, source, synced, offset });
                    }
            } else if (!isEmpty(obj)) {
                lyrics = normalizeWordSyncLyrics(obj[uid]?.lyrics || '');
                message = obj[uid]?.message || "NOK";
                title = hasUserSelection ? (obj[uid]?.title || displayTitle || '') : (displayTitle || obj[uid]?.title || '');
                source = obj[uid]?.source || '';
                synced = obj[uid]?.synced ?? false;
                offset = parseOffset(obj[uid]?.offset, 0.0);
            }
        } else {
            // Non-music video: only restore lyrics if explicitly selected by the user
            const hasUserSelection = !isEmpty(obj) && obj[uid]?.userSelected === true && obj[uid]?.message === 'OK';
            if (hasUserSelection) {
                lyrics = obj[uid]?.lyrics || '';
                message = obj[uid]?.message || "OK";
                title = obj[uid]?.title || '';
                source = obj[uid]?.source || '';
                synced = obj[uid]?.synced ?? false;
                offset = parseOffset(obj[uid]?.offset, 0.0);
            } else {
                lyrics = '';
                message = "NOK";
                title = buildDisplayTitle(val, channel);
                source = '';
                synced = false;
                offset = 0.0;
            }
        }

        if (searchSignal.aborted || session.uid !== uid) {
            return;
        }

        if (!profanityCheck || profanityCheck == undefined) {
            profanityCheck = true;
        }

        const mainWorldAlbumArtUrl = platform === 'youtube' ? await getMainWorldAlbumArt(tabId, uid) : '';
        if (searchSignal.aborted || session.uid !== uid) {
            return;
        }

        await chrome.scripting.executeScript({
            target: { tabId },
            function: (lyrics, message, uid, title, profanityCheck, synced, offset, fuzzyProfanityDictionary, source, YT_SEL, YTF_SEL, YTM_SEL, initialFontSize, isMusic, isRateLimited, rateLimitRetryAfter, currentPlatform, initialAlbumArtUrl) => {
                function getTrusted(s) {
                    if (window.trustedTypes && window.trustedTypes.createPolicy) {
                        if (!window._freemiumPolicy) {
                            try {
                                window._freemiumPolicy = window.trustedTypes.createPolicy('freemiumPolicy', {
                                    createHTML: (raw) => raw
                                });
                            } catch (e) {}
                        }
                        if (window._freemiumPolicy) return window._freemiumPolicy.createHTML(s);
                    }
                    return s;
                }

                function setSafeHTML(elem, htmlStr) {
                    elem.innerHTML = getTrusted(htmlStr);
                }

                const isYtMusic = currentPlatform === 'ytmusic' || window.location.hostname.includes('music.youtube');

                if (!isYtMusic) {
                    const watchFlexy = document.querySelector('ytd-watch-flexy:not([hidden])');
                    if (!watchFlexy) return;
                    const domUid = watchFlexy.getAttribute('video-id');
                    if (uid && domUid && domUid !== uid) return;
                } else {
                    let domUid = null;
                    try {
                        const mp = document.getElementById('movie_player');
                        if (mp && typeof mp.getVideoData === 'function') {
                            domUid = mp.getVideoData()?.video_id;
                        }
                    } catch (e) {}
                    if (!domUid) {
                        const urlParams = new URLSearchParams(window.location.search);
                        domUid = urlParams.get('v');
                    }
                    if (uid && domUid && domUid !== uid) return;
                }

                const isSplitScrollYouTube = () => {
                    const wf = document.querySelector('ytd-watch-flexy:not([hidden])');
                    if (!wf) return false;
                    if (wf.hasAttribute('split-scroll') || wf.hasAttribute('using-fixed-panel')) return true;
                    const sec = wf.querySelector('#secondary');
                    if (!sec) return false;
                    if (sec.querySelector(':scope > #secondary-split-scroll-spacer')) return true;
                    const cs = window.getComputedStyle(sec);
                    return cs.position === 'fixed' && cs.flexDirection === 'row';
                };

                const resolveYouTubeTarget = (isNarrow) => {
                    if (isNarrow) return YT_SEL.LAYOUT.PRIMARY;
                    if (isSplitScrollYouTube() && document.querySelector(YT_SEL.LAYOUT.SECONDARY_INNER)) {
                        return YT_SEL.LAYOUT.SECONDARY_INNER;
                    }
                    return YT_SEL.LAYOUT.SECONDARY;
                };

                var ytc = isYtMusic
                    ? (document.querySelector(YTM_SEL.LAYOUT.SIDE_PANEL) || document.querySelector('ytmusic-player-page #side-panel') || document.querySelector(YTM_SEL.LAYOUT.TAB_RENDERER) || document.body)
                    : document.querySelector(resolveYouTubeTarget(window.innerWidth < 1000));

                var container = document.querySelector(YTF_SEL.CONTAINER.CLASS);
                if (container && !isYtMusic && ytc && container.parentElement !== ytc) {
                    if (window.innerWidth < 1000) {
                        container.classList.add('ytf-container-marginTop');
                        ytc.insertBefore(container, ytc.children[1] || null);
                    } else {
                        container.classList.remove('ytf-container-marginTop');
                        ytc.insertBefore(container, ytc.firstChild);
                    }
                }
                var intermediateContainer = container?.querySelector(YTF_SEL.CONTAINER.INTERMEDIATE);
                var lyricElements = [];
                const mediaElem = document.querySelector('video');

                // Ensure live gradient-opacity, progressive blur & word-sync sweep styles apply immediately
                let liveBlurStyle = document.getElementById('ytf-live-blur-style');
                if (!liveBlurStyle) {
                    liveBlurStyle = document.createElement('style');
                    liveBlurStyle.id = 'ytf-live-blur-style';
                    document.head.appendChild(liveBlurStyle);
                }
                liveBlurStyle.textContent = `
                    .yf-blur-overlay { display: none !important; }
                    .intermediateContainer::before,
                    .intermediateContainer::after {
                        content: '' !important;
                        position: absolute !important;
                        left: 0 !important;
                        right: 0 !important;
                        pointer-events: none !important;
                        z-index: 6 !important;
                        -webkit-backdrop-filter: none !important;
                        backdrop-filter: none !important;
                        -webkit-mask-image: none !important;
                        mask-image: none !important;
                    }
                    .intermediateContainer::before {
                        top: 0 !important;
                        height: 110px !important;
                        background: linear-gradient(to top, rgba(11, 7, 20, 0) 0%, rgba(11, 7, 20, 0.06) 25%, rgba(11, 7, 20, 0.18) 55%, rgba(11, 7, 20, 0.34) 80%, rgba(11, 7, 20, 0.5) 100%) !important;
                    }
                    .intermediateContainer::after {
                        bottom: 0 !important;
                        height: 140px !important;
                        background: linear-gradient(to bottom, rgba(11, 7, 20, 0) 0%, rgba(11, 7, 20, 0.06) 25%, rgba(11, 7, 20, 0.18) 55%, rgba(11, 7, 20, 0.34) 80%, rgba(11, 7, 20, 0.5) 100%) !important;
                    }
                    .lyricContainer:not(.unsynced-lyrics) {
                        -webkit-mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 0.2) 0px, rgba(0, 0, 0, 0.45) 30px, rgba(0, 0, 0, 0.72) 65px, rgba(0, 0, 0, 0.92) 95px, #000 120px, #000 calc(100% - 145px), rgba(0, 0, 0, 0.92) calc(100% - 115px), rgba(0, 0, 0, 0.72) calc(100% - 80px), rgba(0, 0, 0, 0.45) calc(100% - 40px), rgba(0, 0, 0, 0.2) 100%) !important;
                        mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 0.2) 0px, rgba(0, 0, 0, 0.45) 30px, rgba(0, 0, 0, 0.72) 65px, rgba(0, 0, 0, 0.92) 95px, #000 120px, #000 calc(100% - 145px), rgba(0, 0, 0, 0.92) calc(100% - 115px), rgba(0, 0, 0, 0.72) calc(100% - 80px), rgba(0, 0, 0, 0.45) calc(100% - 40px), rgba(0, 0, 0, 0.2) 100%) !important;
                    }
                    @keyframes yfEdgeProgressiveBlur {
                        0% { filter: blur(4px); }
                        8% { filter: blur(2px); }
                        18%, 80% { filter: blur(0px); }
                        91% { filter: blur(2px); }
                        100% { filter: blur(4px); }
                    }
                    @supports (animation-timeline: view()) {
                        .lyricContainer:not(.unsynced-lyrics) .lyric-line:not(.active-lyric) {
                            animation: yfEdgeProgressiveBlur linear both !important;
                            animation-timeline: view(block) !important;
                            animation-range: cover 8% cover 92% !important;
                        }
                    }
                    .yf-word-upcoming {
                        color: rgba(255, 255, 255, 0.38) !important;
                        -webkit-text-fill-color: currentColor !important;
                        background: none !important;
                        opacity: 0.75 !important;
                    }
                    .yf-word-current {
                        opacity: 1 !important;
                        font-weight: 600 !important;
                        background-image: linear-gradient(90deg, #ffffff 0%, #ffffff var(--yf-word-fill, 0%), rgba(255, 255, 255, 0.38) calc(var(--yf-word-fill, 0%) + 6%), rgba(255, 255, 255, 0.38) 100%) !important;
                        -webkit-background-clip: text !important;
                        background-clip: text !important;
                        -webkit-text-fill-color: transparent !important;
                        color: transparent !important;
                        filter: drop-shadow(0 0 6px rgba(255, 255, 255, 0.38)) !important;
                    }
                    .yf-word-sung {
                        color: #ffffff !important;
                        -webkit-text-fill-color: currentColor !important;
                        background: none !important;
                        opacity: 1 !important;
                        font-weight: 600 !important;
                    }
                `;

                if (container && isYtMusic) {
                    container.setAttribute('data-platform', 'ytmusic');
                    if (!container.getAttribute('data-ytm-mode')) {
                        container.setAttribute('data-ytm-mode', 'freemium');
                    }
                    container.setAttribute('data-search-state', 'collapsed');
                    if (ytc && container.parentElement !== ytc) {
                        ytc.appendChild(container);
                    }
                    if (ytc) {
                        ytc.setAttribute('data-ytf-mode', container.getAttribute('data-ytm-mode'));
                    }
                }

                const wasAlreadyRendered = Boolean(
                    container &&
                    container._currentUid === uid &&
                    container.getAttribute('data-uid') === uid &&
                    container.querySelector(YTF_SEL.CONTAINER.LYRIC_CONTAINER)
                );

                if (container) {
                    container._currentUid = uid;
                }

                if (mediaElem) {
                    mediaElem.setAttribute('ytf-data-offset', offset);
                }

                function clampFontSize(sizeStr) {
                    const val = parseFloat(sizeStr);
                    if (isNaN(val)) return '24px';
                    const clamped = Math.min(Math.max(val, 14), 36);
                    return Math.round(clamped) + 'px';
                }

                if (!container) {
                    var header = document.createElement('div');
                    var progressbar = document.createElement("progress");
                    container = document.createElement('div');

                    var linkElement2 = document.createElement('link');
                    linkElement2.rel = 'stylesheet';
                    linkElement2.href = 'https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20,300,0,0';
                    document.head.appendChild(linkElement2);

                    var linkElement3 = document.createElement('link');
                    linkElement3.rel = 'stylesheet';
                    linkElement3.href = 'https://fonts.googleapis.com/css2?family=Oswald:wght@300&family=Saira+Extra+Condensed:wght@500&display=swap';
                    document.head.appendChild(linkElement3);

                    var linkElement4 = document.createElement('link');
                    linkElement4.rel = 'stylesheet';
                    linkElement4.href = 'https://fonts.googleapis.com/css2?family=Fira+Sans:ital,wght@0,100;0,200;0,300;0,400;0,500;0,600;0,700;0,800;0,900;1,100;1,200;1,300;1,400;1,500;1,600;1,700;1,800;1,900&display=swap';
                    document.head.appendChild(linkElement4);

                    header.id = 'header';
                    header.className = 'yf-header';

                    container.id = 'yf-container';
                    container.className = 'yf-container';
                    if (window.innerWidth < 1000) {
                        container.classList.add('ytf-container-marginTop');
                    }

                    var logoContainerDiv = document.createElement("div");
                    logoContainerDiv.className = "yf-logo-container";

                    var logoSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                    logoSvg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
                    logoSvg.setAttribute("width", "31");
                    logoSvg.setAttribute("height", "32");
                    logoSvg.setAttribute("viewBox", "0 0 1024 1024");
                    logoSvg.classList.add("yf-logo-svg");

                    var path1 = document.createElementNS("http://www.w3.org/2000/svg", "path");
                    path1.setAttribute("fill", "#FC0100");
                    path1.setAttribute("d", "M497.268 276.736C569.711 276.396 642.135 279.114 714.349 284.881C727.446 285.968 740.525 287.277 753.578 288.806C762.329 289.799 773.414 290.9 781.817 293.23C795.119 296.897 807.298 303.82 817.254 313.373C827.078 322.74 834.543 334.301 839.039 347.108C843.577 359.777 845.063 374.58 847.007 387.876C858.627 467.352 858.43 548.006 848.033 627.6C846.074 642.592 845.426 659.295 840.797 673.725C836.646 686.45 829.643 698.058 820.323 707.664C793.908 735.032 759.734 733.521 724.49 736.863C659.05 743.177 593.366 746.622 527.625 747.19C455.787 747.44 383.977 744.327 312.431 737.858C299.624 736.809 286.823 735.68 274.03 734.471C247.281 731.948 226.202 729.921 206.282 709.991C196.308 700.013 188.215 688.687 183.633 675.14C178.552 660.121 178.181 643.987 175.971 628.407C172.016 595.768 168.915 561.886 168.02 528.999C166.884 487.303 170.372 444.976 175.412 403.616C177.66 385.167 179.645 363.75 185.764 346.264C189.674 335.005 195.987 324.733 204.266 316.159C212.168 307.974 224.681 298.99 235.62 295.684C258.55 288.753 284.987 287.203 308.733 285.017C371.384 279.247 434.386 277.827 497.268 276.736Z");
                    logoSvg.appendChild(path1);

                    var path2 = document.createElementNS("http://www.w3.org/2000/svg", "path");
                    path2.setAttribute("fill", "#EEEEED");
                    path2.setAttribute("d", "M482.546 379.687C487.355 378.959 499.46 379.307 504.518 379.339L542.029 379.427C588.699 379.22 635.37 379.252 682.04 379.524C673.664 399.79 665.433 420.116 657.349 440.5L515.341 440.422C509.241 453.903 502.839 469.987 497.507 483.85C539.887 484.81 582.436 483.069 625.463 484.098C619.41 501.742 609.041 525.293 601.855 543.048L569.115 542.684L474.236 542.552C469.347 553.387 464.524 565.758 459.907 576.874C450.442 599.536 441.123 622.258 431.952 645.04C402.498 644.256 372.473 644.849 342.941 645.015C364.752 591.016 387.026 537.206 409.76 483.59L426.614 442.782C439.178 411.884 444.923 384.546 482.546 379.687Z");
                    logoSvg.appendChild(path2);

                    logoContainerDiv.appendChild(logoSvg);

                    var freemiumSpan = document.createElement("span");
                    freemiumSpan.className = "freemium";
                    freemiumSpan.textContent = "Free Mium";
                    logoContainerDiv.appendChild(freemiumSpan);

                    var nowPlayingDiv = document.createElement("div");
                    nowPlayingDiv.className = "now-playing-div";

                    var nowPlayingText = document.createElement("input");
                    nowPlayingText.setAttribute("autocomplete", "off");
                    nowPlayingText.setAttribute("spellcheck", "false");
                    nowPlayingText.id = "now-playing-text-input";
                    nowPlayingText.className = "now-playing-text-input";
                    nowPlayingText.value = title;
                    nowPlayingText.placeholder = "song - artist";
                    nowPlayingText.setAttribute("data-current-title", title);
                    nowPlayingText.title = "Click to search or edit song";

                    var searchBtn = document.createElement("button");
                    searchBtn.type = "button";
                    searchBtn.className = "yf-search-btn";
                    searchBtn.title = "Search lyrics";
                    searchBtn.setAttribute("aria-label", "Search lyrics");
                    setSafeHTML(searchBtn, `
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                            <path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/>
                        </svg>
                    `);

                    nowPlayingText.addEventListener('focus', () => {
                        nowPlayingDiv.classList.add('active-input');
                        if (nowPlayingText.value && nowPlayingText.value === nowPlayingText.getAttribute('data-current-title')) {
                            nowPlayingText.select();
                        }
                    });

                    nowPlayingText.addEventListener('blur', () => {
                        nowPlayingDiv.classList.remove('active-input');
                    });

                    nowPlayingText.addEventListener('keydown', (e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            const qVal = nowPlayingText.value.trim() || (nowPlayingText.getAttribute('data-current-title') || '').trim();
                            if (qVal && container._performSearch) {
                                container._performSearch(qVal);
                            }
                        } else if (e.key === 'Escape') {
                            nowPlayingText.value = nowPlayingText.getAttribute('data-current-title') || '';
                            nowPlayingText.blur();
                            if (container._closeSearchResults) {
                                container._closeSearchResults();
                            }
                        }
                    });

                    searchBtn.addEventListener('mousedown', (e) => {
                        e.preventDefault();
                    });

                    searchBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        const liveInput = container.querySelector(YTF_SEL.HEADER.NOW_PLAYING_INPUT) || nowPlayingText;
                        const queryVal = (liveInput.value || '').trim() || (liveInput.getAttribute('data-current-title') || '').trim();
                        if (queryVal && container._performSearch) {
                            if (!liveInput.value.trim()) {
                                liveInput.value = queryVal;
                            }
                            container._performSearch(queryVal);
                        } else {
                            liveInput.focus();
                        }
                    });

                    var inlineCloseBtn = document.createElement("button");
                    inlineCloseBtn.type = "button";
                    inlineCloseBtn.className = "yf-search-close-btn";
                    inlineCloseBtn.title = "Close search";
                    inlineCloseBtn.setAttribute("aria-label", "Close search");
                    setSafeHTML(inlineCloseBtn, `
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
                            <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>
                        </svg>
                    `);
                    inlineCloseBtn.addEventListener('mousedown', (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                    });
                    inlineCloseBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        if (container._closeSearchResults) {
                            container._closeSearchResults();
                        }
                        nowPlayingText.blur();
                    });

                    nowPlayingDiv.appendChild(nowPlayingText);
                    nowPlayingDiv.appendChild(inlineCloseBtn);

                    var menuSpan = document.createElement("span");
                    menuSpan.className = "yf-menu";
                    menuSpan.title = "Options";
                    menuSpan.setAttribute("aria-label", "Options");
                    setSafeHTML(menuSpan, `
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" style="display:block;pointer-events:none;">
                            <circle cx="12" cy="5.5" r="1.75"/>
                            <circle cx="12" cy="12" r="1.75"/>
                            <circle cx="12" cy="18.5" r="1.75"/>
                        </svg>
                    `);

                    var yfDropdown = document.createElement('div');
                    yfDropdown.id = 'yf-dropdown';
                    yfDropdown.className = 'yf-dropdown';

                    const ul = document.createElement('ul');

                    const getTargetVideoID = (url) => {
                        try {
                            return new URL(url).searchParams.get('v') || '';
                        } catch (e) {
                            return '';
                        }
                    };

                    ['Font Size', 'Lyric Offset', 'Report'].forEach((optionText) => {
                        const li = ul.appendChild(document.createElement('li'));
                        li.className = 'yf-dd-list';

                        switch (optionText) {
                            case 'Font Size': {
                                var svgElement = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                                svgElement.setAttribute("height", "18");
                                svgElement.setAttribute("viewBox", "0 -960 960 960");
                                svgElement.setAttribute("width", "18");
                                svgElement.classList.add('material-symbols-outlined', 'yf-dd-list-icon');
                                var pathElement = document.createElementNS("http://www.w3.org/2000/svg", "path");
                                pathElement.setAttribute("d", "M592.54-687.001H432.385q-12.628 0-21.467-8.853-8.84-8.852-8.84-21.499 0-12.646 8.84-21.646 8.839-9 21.467-9h381.307q12.628 0 21.467 8.853 8.84 8.853 8.84 21.499 0 12.647-8.84 21.646-8.839 9-21.467 9H653.537v444.693q0 12.628-8.852 21.467-8.853 8.84-21.5 8.84-12.646 0-21.646-8.952-8.999-8.952-8.999-21.74v-444.308ZM235.232-496.924h-88.924q-12.628 0-21.467-8.853-8.84-8.852-8.84-21.499 0-12.646 8.84-21.646 8.839-9 21.467-9h238.461q12.628 0 21.467 8.853 8.84 8.852 8.84 21.499 0 12.646-8.84 21.646-8.839 9-21.467 9h-88.924v254.616q0 12.628-8.853 21.467-8.852 8.84-21.499 8.84-12.646 0-21.454-8.84-8.807-8.839-8.807-21.467v-254.616Z");
                                svgElement.appendChild(pathElement);
                                li.appendChild(svgElement);

                                li.appendChild(document.createElement('span')).className = 'yf-dd-item-cont';
                                li.lastChild.textContent = optionText;

                                svgElement = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                                svgElement.setAttribute("height", "18");
                                svgElement.setAttribute("viewBox", "0 -960 960 960");
                                svgElement.setAttribute("width", "18");
                                svgElement.classList.add('sFont', 'material-symbols-outlined');
                                pathElement = document.createElementNS("http://www.w3.org/2000/svg", "path");
                                pathElement.setAttribute("d", "M609.975-454.001q-11.033 0-18.657-7.418-7.625-7.418-7.625-18.384 0-10.966 7.463-18.581t18.496-7.615h215.757q11.033 0 18.658 7.418 7.624 7.418 7.624 18.384 0 10.966-7.463 18.581t-18.495 7.615H609.975Zm-403.58 79.846-40.781 106.847q-2.846 7.154-9.546 12.23-6.701 5.077-15.653 5.077-13.975 0-22.464-11.75-8.489-11.75-2.412-25.095L275.54-693.231q3.461-7.384 9.696-12.076 6.234-4.692 14.841-4.692h19.493q8.121 0 14.467 4.692t9.808 12.076l160.399 406.022q4.909 13.44-3.293 25.324-8.203 11.884-22.177 11.884-9.466 0-16.529-4.829-7.063-4.83-10.006-13.282l-39.777-106.043H206.395Zm16.681-47.844H394.77l-83.203-219.002h-4.644l-83.847 219.002Z");
                                svgElement.appendChild(pathElement);
                                li.appendChild(svgElement);

                                li.lastChild.addEventListener('click', () => {
                                    var fontSizeElement = li.querySelector(YTF_SEL.DROPDOWN.FONT_SIZE);
                                    var currentFontSize = fontSizeElement.textContent ? parseFloat(fontSizeElement.textContent) : 24;
                                    if (currentFontSize > 14) {
                                        var fontSize = clampFontSize((currentFontSize - 1) + 'px');
                                        var lc = document.querySelector(YTF_SEL.CONTAINER.LYRIC_CONTAINER);
                                        if (lc) lc.style.fontSize = fontSize;
                                        try { localStorage.setItem('fontSize', fontSize); } catch(e) {}
                                        chrome.runtime.sendMessage({ type: 'SAVE_FONT_SIZE', fontSize: fontSize });
                                        if (fontSizeElement) fontSizeElement.textContent = fontSize;
                                        effectiveFontSize = fontSize;
                                    }
                                });

                                li.appendChild(document.createElement('span')).className = 'yf-fontSize';
                                li.lastChild.id = 'yf-font-size';
                                var localFontSize = clampFontSize(initialFontSize || localStorage.getItem('fontSize') || '24px');
                                li.lastChild.textContent = localFontSize;

                                svgElement = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                                svgElement.setAttribute("height", "18");
                                svgElement.setAttribute("viewBox", "0 -960 960 960");
                                svgElement.setAttribute("width", "18");
                                svgElement.classList.add('sFont', 'material-symbols-outlined');
                                pathElement = document.createElementNS("http://www.w3.org/2000/svg", "path");
                                pathElement.setAttribute("d", "m206.395-374.155-40.781 106.847q-2.846 7.154-9.546 12.23-6.701 5.077-15.653 5.077-13.975 0-22.464-11.75-8.489-11.75-2.412-25.095L275.54-693.231q3.461-7.384 9.696-12.076 6.234-4.692 14.841-4.692h19.493q8.121 0 14.467 4.692t9.808 12.076l160.399 406.022q4.909 13.44-3.293 25.324-8.203 11.884-22.177 11.884-9.466 0-16.529-4.829-7.063-4.83-10.006-13.282l-39.777-106.043H206.395Zm16.681-47.844H394.77l-83.203-219.002h-4.644l-83.847 219.002Zm468.617-32.253h-82.001q-11.05 0-18.524-7.503-7.475-7.503-7.475-18.492t7.475-18.41q7.474-7.42 18.524-7.42h82.001v-81.689q0-10.984 7.418-18.609 7.418-7.624 18.384-7.624 10.966 0 18.455 7.475 7.49 7.474 7.49 18.524v82.001h82.168q11.086 0 18.585 7.478 7.498 7.479 7.498 18.534 0 11.056-7.498 18.521-7.499 7.465-18.585 7.465H743.44V-372q0 11.05-7.503 18.524-7.503 7.475-18.258 7.475-11.056 0-18.521-7.499-7.465-7.499-7.465-18.584v-82.168Z");
                                svgElement.appendChild(pathElement);
                                li.appendChild(svgElement);

                                li.lastChild.addEventListener('click', () => {
                                    var fontSizeElement = li.querySelector(YTF_SEL.DROPDOWN.FONT_SIZE);
                                    var currentFontSize = fontSizeElement.textContent ? parseFloat(fontSizeElement.textContent) : 24;
                                    if (currentFontSize < 36) {
                                        var fontSize = clampFontSize((currentFontSize + 1) + 'px');
                                        var lc = document.querySelector(YTF_SEL.CONTAINER.LYRIC_CONTAINER);
                                        if (lc) lc.style.fontSize = fontSize;
                                        try { localStorage.setItem('fontSize', fontSize); } catch(e) {}
                                        chrome.runtime.sendMessage({ type: 'SAVE_FONT_SIZE', fontSize: fontSize });
                                        if (fontSizeElement) fontSizeElement.textContent = fontSize;
                                        effectiveFontSize = fontSize;
                                    }
                                });
                                break;
                            }
                            case 'Lyric Offset': {
                                var svgElement = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                                svgElement.setAttribute("height", "18");
                                svgElement.setAttribute("viewBox", "0 -960 960 960");
                                svgElement.setAttribute("width", "18");
                                svgElement.classList.add('material-symbols-outlined', 'yf-dd-list-icon');
                                var pathElement = document.createElementNS("http://www.w3.org/2000/svg", "path");
                                pathElement.setAttribute("d", "M252.31-400v60h-80q-29.92 0-51.12-21.24Q100-382.48 100-412.31v-375.38q0-29.83 21.24-51.07Q142.48-860 172.31-860h375.38q29.83 0 51.07 21.24Q620-817.52 620-787.69v80h-60v-80q0-5.39-3.46-8.85t-8.85-3.46H172.31q-5.39 0-8.85 3.46t-3.46 8.85v375.38q0 5.39 3.46 8.85t8.85 3.46h80Zm160 300q-29.83 0-51.07-21.24Q340-142.48 340-172.31v-375.38q0-29.83 21.24-51.07Q382.48-620 412.31-620h375.38q29.83 0 51.07 21.24Q860-577.52 860-547.69v375.38q0 29.83-21.24 51.07Q817.52-100 787.69-100H412.31Z");
                                svgElement.appendChild(pathElement);
                                li.appendChild(svgElement);

                                li.appendChild(document.createElement('span')).className = 'yf-dd-item-cont';
                                li.lastChild.textContent = optionText;

                                const decrementBtn = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                                decrementBtn.setAttribute("height", "18");
                                decrementBtn.setAttribute("viewBox", "0 -960 960 960");
                                decrementBtn.setAttribute("width", "18");
                                decrementBtn.id = 'ytf-offset-decrement';
                                decrementBtn.classList.add('sFont', 'material-symbols-outlined');
                                decrementBtn.setAttribute('title', 'Decrease offset (hold to rapidly decrease)');
                                decrementBtn.setAttribute('aria-label', 'Decrease offset');
                                pathElement = document.createElementNS("http://www.w3.org/2000/svg", "path");
                                pathElement.setAttribute("d", "M609.975-454.001q-11.033 0-18.657-7.418-7.625-7.418-7.625-18.384 0-10.966 7.463-18.581t18.496-7.615h215.757q11.033 0 18.658 7.418 7.624 7.418 7.624 18.384 0 10.966-7.463 18.581t-18.495 7.615H609.975Zm-403.58 79.846-40.781 106.847q-2.846 7.154-9.546 12.23-6.701 5.077-15.653 5.077-13.975 0-22.464-11.75-8.489-11.75-2.412-25.095L275.54-693.231q3.461-7.384 9.696-12.076 6.234-4.692 14.841-4.692h19.493q8.121 0 14.467 4.692t9.808 12.076l160.399 406.022q4.909 13.44-3.293 25.324-8.203 11.884-22.177 11.884-9.466 0-16.529-4.829-7.063-4.83-10.006-13.282l-39.777-106.043H206.395Zm16.681-47.844H394.77l-83.203-219.002h-4.644l-83.847 219.002Z");
                                decrementBtn.appendChild(pathElement);
                                li.appendChild(decrementBtn);

                                const offsetInput = document.createElement('input');
                                offsetInput.className = 'yf-fontSize yf-clearInput';
                                offsetInput.id = 'yf-offset-text';
                                offsetInput.type = 'number';
                                offsetInput.step = '0.25';
                                const parsedInitialOffset = typeof offset === 'number' ? offset : (parseFloat(offset) || 0);
                                offsetInput.value = parsedInitialOffset.toFixed(2);
                                li.appendChild(offsetInput);

                                const incrementBtn = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                                incrementBtn.setAttribute("height", "18");
                                incrementBtn.setAttribute("viewBox", "0 -960 960 960");
                                incrementBtn.setAttribute("width", "18");
                                incrementBtn.classList.add('sFont', 'material-symbols-outlined');
                                incrementBtn.id = 'ytf-offset-increment';
                                incrementBtn.setAttribute('title', 'Increase offset (hold to rapidly increase)');
                                incrementBtn.setAttribute('aria-label', 'Increase offset');
                                pathElement = document.createElementNS("http://www.w3.org/2000/svg", "path");
                                pathElement.setAttribute("d", "m206.395-374.155-40.781 106.847q-2.846 7.154-9.546 12.23-6.701 5.077-15.653 5.077-13.975 0-22.464-11.75-8.489-11.75-2.412-25.095L275.54-693.231q3.461-7.384 9.696-12.076 6.234-4.692 14.841-4.692h19.493q8.121 0 14.467 4.692t9.808 12.076l160.399 406.022q4.909 13.44-3.293 25.324-8.203 11.884-22.177 11.884-9.466 0-16.529-4.829-7.063-4.83-10.006-13.282l-39.777-106.043H206.395Zm16.681-47.844H394.77l-83.203-219.002h-4.644l-83.847 219.002Zm468.617-32.253h-82.001q-11.05 0-18.524-7.503-7.475-7.503-7.475-18.492t7.475-18.41q7.474-7.42 18.524-7.42h82.001v-81.689q0-10.984 7.418-18.609 7.418-7.624 18.384-7.624 10.966 0 18.455 7.475 7.49 7.474 7.49 18.524v82.001h82.168q11.086 0 18.585 7.478 7.498 7.479 7.498 18.534 0 11.056-7.498 18.521-7.499 7.465-18.585 7.465H743.44V-372q0 11.05-7.503 18.524-7.503 7.475-18.258 7.475-11.056 0-18.521-7.499-7.465-7.499-7.465-18.584v-82.168Z");
                                incrementBtn.appendChild(pathElement);
                                li.appendChild(incrementBtn);

                                const persistOffset = (newOffset) => {
                                    const targetUid = container.getAttribute('data-uid') || uid || getTargetVideoID(window.location.href);
                                    if (!targetUid || isNaN(newOffset)) return;
                                    try {
                                        chrome.runtime.sendMessage({
                                            type: 'SAVE_OFFSET',
                                            uid: targetUid,
                                            offset: newOffset
                                        });
                                    } catch (e) {}
                                };

                                const setupOffsetButton = (btn, delta) => {
                                    let pressTimer = null;
                                    let repeatInterval = null;
                                    let isHolding = false;
                                    let activePointerId = null;
                                    let intermediateSaveTimer = null;

                                    const applyStep = () => {
                                        let cur = parseFloat(mediaElem?.getAttribute('ytf-data-offset'));
                                        if (isNaN(cur)) cur = 0;
                                        const updated = Math.round((cur + delta) * 100) / 100;
                                        if (offsetInput) {
                                            offsetInput.value = updated.toFixed(2);
                                        }
                                        if (mediaElem) {
                                            mediaElem.setAttribute('ytf-data-offset', updated);
                                            if (typeof mediaElem._syncCurrentLyric === 'function') {
                                                mediaElem._syncCurrentLyric(true);
                                            }
                                        }
                                        return updated;
                                    };

                                    const triggerSave = () => {
                                        const finalVal = parseFloat(mediaElem?.getAttribute('ytf-data-offset')) || 0;
                                        persistOffset(finalVal);
                                    };

                                    const onPointerDown = (e) => {
                                        if (e.button !== undefined && e.button !== 0) return;
                                        e.preventDefault();
                                        e.stopPropagation();

                                        isHolding = true;
                                        activePointerId = e.pointerId;
                                        try {
                                            btn.setPointerCapture(e.pointerId);
                                        } catch (err) {}

                                        applyStep();

                                        clearTimeout(pressTimer);
                                        clearInterval(repeatInterval);
                                        clearTimeout(intermediateSaveTimer);

                                        pressTimer = setTimeout(() => {
                                            repeatInterval = setInterval(() => {
                                                applyStep();
                                                clearTimeout(intermediateSaveTimer);
                                                intermediateSaveTimer = setTimeout(triggerSave, 400);
                                            }, 85);
                                        }, 350);
                                    };

                                    const onPointerUp = (e) => {
                                        if (!isHolding) return;
                                        isHolding = false;
                                        clearTimeout(pressTimer);
                                        clearInterval(repeatInterval);
                                        clearTimeout(intermediateSaveTimer);

                                        if (activePointerId !== null) {
                                            try {
                                                if (btn.hasPointerCapture(activePointerId)) {
                                                    btn.releasePointerCapture(activePointerId);
                                                }
                                            } catch (err) {}
                                            activePointerId = null;
                                        }

                                        triggerSave();
                                    };

                                    btn.addEventListener('pointerdown', onPointerDown);
                                    btn.addEventListener('pointerup', onPointerUp);
                                    btn.addEventListener('pointercancel', onPointerUp);
                                    btn.addEventListener('contextmenu', (e) => e.preventDefault());
                                };

                                setupOffsetButton(decrementBtn, -0.25);
                                setupOffsetButton(incrementBtn, 0.25);

                                let inputDebounceTimer;
                                const handleInputChange = (immediate = false) => {
                                    let val = parseFloat(offsetInput.value);
                                    if (isNaN(val)) {
                                        if (immediate) {
                                            offsetInput.value = '0.00';
                                            val = 0;
                                        } else {
                                            return;
                                        }
                                    }
                                    val = Math.round(val * 100) / 100;
                                    if (immediate) {
                                        offsetInput.value = val.toFixed(2);
                                    }
                                    if (mediaElem) {
                                        mediaElem.setAttribute('ytf-data-offset', val);
                                        if (typeof mediaElem._syncCurrentLyric === 'function') {
                                            mediaElem._syncCurrentLyric(true);
                                        }
                                    }
                                    clearTimeout(inputDebounceTimer);
                                    if (immediate) {
                                        persistOffset(val);
                                    } else {
                                        inputDebounceTimer = setTimeout(() => {
                                            persistOffset(val);
                                        }, 400);
                                    }
                                };

                                offsetInput.addEventListener('input', () => handleInputChange(false));
                                offsetInput.addEventListener('change', () => handleInputChange(true));
                                break;
                            }
                            case 'Report': {
                                var svgElement = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                                svgElement.setAttribute("height", "18");
                                svgElement.setAttribute("viewBox", "0 -960 960 960");
                                svgElement.setAttribute("width", "18");
                                svgElement.classList.add('yf-dd-list-icon', 'material-symbols-outlined');
                                var pathElement = document.createElementNS("http://www.w3.org/2000/svg", "path");
                                pathElement.setAttribute("d", "M479.789-311.539q11.942 0 20.23-8.078t8.288-20.019q0-11.941-8.078-20.229-8.077-8.289-20.018-8.289-11.942 0-20.23 8.078t-8.288 20.019q0 11.941 8.078 20.229 8.077 8.289 20.018 8.289Zm.014-111.23q10.966 0 18.581-7.474 7.615-7.475 7.615-18.525v-189.54q0-11.05-7.418-18.524-7.418-7.475-18.384-7.475-10.966 0-18.581 7.475-7.615 7.474-7.615 18.524v189.54q0 11.05 7.418 18.525 7.418 7.474 18.384 7.474ZM376.385-164.001q-12.855 0-24.504-4.616-11.65-4.615-21.496-14.461L183.078-331.385q-8.889-9.021-13.983-21.195-5.094-12.173-5.094-24.805v-206.23q0-12.855 4.616-24.504 4.615-11.65 14.461-21.496l147.307-147.307q9.846-9.846 14.461-14.461 11.649-4.616 24.504-4.616h207.23q12.855 0 24.504 4.616 11.65 4.615 21.496 14.461l147.307 147.307q9.846 9.846 14.461 21.496 4.616 11.649 4.616 24.504v207.23q0 12.855-4.616 24.504-4.615 11.65-14.461 21.496L628.615-183.078q-9.021 8.889-21.195 13.983-12.173 5.094-24.805 5.094h-206.23ZM371-216h218l155-155v-218L588-744H371L216-589v218l155 155Zm109-264Z");
                                svgElement.appendChild(pathElement);
                                li.appendChild(svgElement);

                                const reportLinkContainer = document.createElement('div');
                                const reportLink = document.createElement('a');
                                reportLink.setAttribute("id", "report");
                                reportLink.setAttribute("class", "yf-reportLink");
                                reportLink.setAttribute("href", "mailto:uncannyrishabh@gmail.com?subject=REPORT%20%7C%20YTF&body=%3Cdescribe_issue_here%3E%0A%3Cattach_screenshot%3E");
                                reportLink.innerText = 'Report an issue';
                                reportLinkContainer.appendChild(reportLink);
                                reportLinkContainer.className = 'yf-dd-item-cont yf-report-container';
                                li.appendChild(reportLinkContainer);
                                break;
                            }
                        }
                    });

                    yfDropdown.appendChild(ul);

                    menuSpan.addEventListener('click', (e) => {
                        e.stopPropagation();
                        yfDropdown.style.display = (yfDropdown.style.display === 'none' || yfDropdown.style.display === '') ? 'block' : 'none';
                    });

                    ytc?.addEventListener('mousedown', (event) => {
                        if (!yfDropdown.contains(event.target) && !menuSpan.contains(event.target)) {
                            yfDropdown.style.display = 'none';
                        }
                    });

                    var collapseBtn = document.createElement("button");
                    collapseBtn.id = "yf-collapse-btn";
                    collapseBtn.className = "yf-collapse-btn";
                    collapseBtn.title = "Collapse";
                    collapseBtn.setAttribute("aria-label", "Toggle lyrics panel");
                    setSafeHTML(collapseBtn, `
                        <svg class="yf-collapse-icon" viewBox="0 0 24 24" width="22" height="22">
                            <path fill="currentColor" d="M7.41 15.41L12 10.83l4.59 4.58L18 14l-6-6-6 6 1.41 1.41z"/>
                        </svg>
                    `);

                    const toggleCollapse = (e) => {
                        if (e) e.stopPropagation();
                        const isCollapsed = container.classList.toggle(YTF_SEL.CONTAINER.COLLAPSED_CLASS);
                        collapseBtn.title = isCollapsed ? 'Expand' : 'Collapse';
                        try {
                            localStorage.setItem('ytf-collapsed', isCollapsed ? 'true' : 'false');
                        } catch (err) {}

                        const currentUid = container._currentUid || container.getAttribute('data-uid') || uid;
                        if (isCollapsed) {
                            if (currentUid) {
                                container.setAttribute('data-manually-closed-uid', currentUid);
                                try {
                                    sessionStorage.setItem('ytf-manually-closed-uid', currentUid);
                                } catch (err) {}
                            }
                        } else {
                            container.removeAttribute('data-manually-closed-uid');
                            try {
                                sessionStorage.removeItem('ytf-manually-closed-uid');
                            } catch (err) {}
                        }

                        // When icon is open (arrow up), use existing method to find out the lyric to highlight based on timestamp and highlight that lyric
                        if (!isCollapsed && mediaElem) {
                            if (typeof mediaElem._syncCurrentLyric === 'function') {
                                mediaElem._syncCurrentLyric(true);
                                requestAnimationFrame(() => {
                                    setTimeout(() => {
                                        if (typeof mediaElem._syncCurrentLyric === 'function') {
                                            mediaElem._syncCurrentLyric(true);
                                        }
                                    }, 50);
                                });
                            }
                        }
                    };

                    collapseBtn.addEventListener('click', toggleCollapse);

                    header.addEventListener('click', (e) => {
                        if (e.target.closest(YTF_SEL.DROPDOWN.ROOT) ||
                            e.target.closest(YTF_SEL.HEADER.MENU_BTN) ||
                            e.target.closest(YTF_SEL.HEADER.NOW_PLAYING_INPUT) ||
                            e.target.closest(YTF_SEL.HEADER.SEARCH_BTN) ||
                            e.target.closest(YTF_SEL.HEADER.COLLAPSE_BTN_CLASS) ||
                            e.target.closest(YTF_SEL.SEARCH.DROPDOWN) ||
                            e.target.closest('a')) {
                            return;
                        }
                        toggleCollapse(e);
                    });

                    const activeUid = uid || (new URL(window.location.href)).searchParams.get('v');
                    const manuallyClosedUid = container.getAttribute('data-manually-closed-uid') || (function () {
                        try { return sessionStorage.getItem('ytf-manually-closed-uid'); } catch (err) { return null; }
                    })();
                    const isManuallyClosedForThisVideo = Boolean(activeUid && manuallyClosedUid === activeUid);

                    if (isManuallyClosedForThisVideo || !isMusic || localStorage.getItem('ytf-collapsed') === 'true') {
                        container.classList.add(YTF_SEL.CONTAINER.COLLAPSED_CLASS);
                        collapseBtn.title = 'Expand';
                    } else {
                        collapseBtn.title = 'Collapse';
                    }

                    var headerTop = document.createElement("div");
                    headerTop.className = "yf-header-top";
                    headerTop.appendChild(logoContainerDiv);

                    var headerActions = document.createElement("div");
                    headerActions.className = "yf-header-actions";
                    headerActions.appendChild(menuSpan);
                    headerActions.appendChild(collapseBtn);
                    headerTop.appendChild(headerActions);
                    headerTop.appendChild(yfDropdown);

                    var headerBottom = document.createElement("div");
                    headerBottom.className = "yf-header-bottom";

                    if (isYtMusic) {
                        container.setAttribute('data-platform', 'ytmusic');
                        if (!container.getAttribute('data-ytm-mode')) {
                            container.setAttribute('data-ytm-mode', 'freemium');
                        }
                        container.setAttribute('data-search-state', 'collapsed');

                        var modeSwitcher = document.createElement('div');
                        modeSwitcher.className = 'yf-mode-switcher';
                        setSafeHTML(modeSwitcher, `
                            <button type="button" class="yf-mode-segment yf-mode-freemium is-active" data-mode="freemium">
                                <span class="yf-mode-dot">F</span>
                                <span>FreeMium</span>
                            </button>
                            <button type="button" class="yf-mode-segment yf-mode-default" data-mode="default">
                                <span>Default</span>
                            </button>
                        `);

                        const collapseSearchBar = () => {
                            if (container._closeSearchResults) {
                                container._closeSearchResults();
                            }
                            container.setAttribute('data-search-state', 'collapsed');
                            nowPlayingText.blur();
                        };

                        const expandSearchBar = (e) => {
                            if (container.getAttribute('data-search-state') === 'expanded') return;
                            if (e) e.stopPropagation();
                            container.setAttribute('data-search-state', 'expanded');
                            setTimeout(() => {
                                nowPlayingText.focus();
                                if (nowPlayingText.value && nowPlayingText.value === nowPlayingText.getAttribute('data-current-title')) {
                                    nowPlayingText.select();
                                }
                            }, 220);
                        };

                        modeSwitcher.querySelectorAll('.yf-mode-segment').forEach((btn) => {
                            btn.addEventListener('click', (e) => {
                                e.stopPropagation();
                                const targetMode = btn.getAttribute('data-mode');
                                if (targetMode === 'default') {
                                    collapseSearchBar();
                                }
                                container.setAttribute('data-ytm-mode', targetMode);
                                if (container.parentElement) {
                                    container.parentElement.setAttribute('data-ytf-mode', targetMode);
                                }
                                modeSwitcher.querySelectorAll('.yf-mode-segment').forEach((b) => {
                                    b.classList.toggle('is-active', b === btn);
                                });
                                if (targetMode === 'freemium' && mediaElem && typeof mediaElem._syncCurrentLyric === 'function') {
                                    requestAnimationFrame(() => mediaElem._syncCurrentLyric(true));
                                }
                            });
                        });

                        headerBottom.appendChild(modeSwitcher);

                        nowPlayingDiv.addEventListener('click', (e) => {
                            if (container.getAttribute('data-search-state') !== 'expanded') {
                                expandSearchBar(e);
                            }
                        });

                        searchBtn.addEventListener('click', (e) => {
                            if (container.getAttribute('data-search-state') !== 'expanded') {
                                e.stopImmediatePropagation();
                                expandSearchBar(e);
                            }
                        }, true);

                        inlineCloseBtn.addEventListener('click', (e) => {
                            e.stopPropagation();
                            collapseSearchBar();
                        });

                        document.addEventListener('click', (e) => {
                            if (container.getAttribute('data-search-state') === 'expanded') {
                                if (!e.target.closest('.now-playing-div') && !e.target.closest('#yf-search-dropdown') && !e.target.closest('.yf-search-btn')) {
                                    collapseSearchBar();
                                }
                            }
                        });
                    }

                    headerBottom.appendChild(nowPlayingDiv);
                    headerBottom.appendChild(searchBtn);

                    header.appendChild(headerTop);
                    header.appendChild(headerBottom);

                    container.appendChild(header);

                    progressbar.id = 'ytf-progressbar';
                    progressbar.className = "pure-material-progress-linear no-animate";
                    progressbar.style.visibility = 'hidden';
                    progressbar.style.opacity = '0';
                    container.appendChild(progressbar);

                    if (isYtMusic) {
                        if (ytc) {
                            ytc.appendChild(container);
                            ytc.setAttribute('data-ytf-mode', container.getAttribute('data-ytm-mode') || 'freemium');
                        }
                    } else if (window.innerWidth < 1000) {
                        ytc.insertBefore(container, ytc.children[1]);
                    } else {
                        ytc.insertBefore(container, ytc.firstChild);
                    }
                }

                function openContainer() {
                    container.classList.remove(YTF_SEL.CONTAINER.COLLAPSED_CLASS);
                    var cBtn = container.querySelector(YTF_SEL.HEADER.COLLAPSE_BTN) || container.querySelector(YTF_SEL.HEADER.COLLAPSE_BTN_CLASS);
                    if (cBtn) cBtn.title = 'Collapse';
                    try {
                        localStorage.setItem('ytf-collapsed', 'false');
                    } catch (e) {}

                    if (mediaElem && typeof mediaElem._syncCurrentLyric === 'function') {
                        mediaElem._syncCurrentLyric(true);
                        requestAnimationFrame(() => {
                            setTimeout(() => {
                                if (typeof mediaElem._syncCurrentLyric === 'function') {
                                    mediaElem._syncCurrentLyric(true);
                                }
                            }, 50);
                        });
                    }
                }

                function closeContainer() {
                    container.classList.add(YTF_SEL.CONTAINER.COLLAPSED_CLASS);
                    var cBtn = container.querySelector(YTF_SEL.HEADER.COLLAPSE_BTN) || container.querySelector(YTF_SEL.HEADER.COLLAPSE_BTN_CLASS);
                    if (cBtn) cBtn.title = 'Expand';
                    try {
                        localStorage.setItem('ytf-collapsed', 'true');
                    } catch (e) {}
                }

                container._openContainer = openContainer;
                container._closeContainer = closeContainer;

                var npt = container.querySelector(YTF_SEL.HEADER.NOW_PLAYING_INPUT);
                var offsetInputElement = container.querySelector(YTF_SEL.DROPDOWN.OFFSET_TEXT);
                if (offsetInputElement) {
                    const numOffset = typeof offset === 'number' ? offset : (parseFloat(offset) || 0);
                    offsetInputElement.value = numOffset.toFixed(2);
                }

                if (npt) {
                    npt.value = title;
                    npt.setAttribute('data-current-title', title);
                    npt.placeholder = 'song - artist';
                }

                var effectiveFontSize = clampFontSize(initialFontSize || localStorage.getItem('fontSize') || '24px');
                var fontSizeDisplay = container.querySelector(YTF_SEL.DROPDOWN.FONT_SIZE);
                if (fontSizeDisplay) {
                    fontSizeDisplay.textContent = effectiveFontSize;
                }
                var existingLyricBox = container.querySelector(YTF_SEL.CONTAINER.LYRIC_CONTAINER);
                if (existingLyricBox) {
                    existingLyricBox.style.fontSize = effectiveFontSize;
                }

                let currentLyrics = lyrics;
                let currentSynced = synced;
                let currentSource = source;

                function formatDuration(sec) {
                    if (sec == null || isNaN(sec) || sec <= 0) return '--:--';
                    const totalSec = Math.round(sec);
                    const m = Math.floor(totalSec / 60);
                    const s = totalSec % 60;
                    return `${m}:${s < 10 ? '0' : ''}${s}`;
                }

                function normalizeWordSyncLyrics(rawLyrics) {
                    if (!Array.isArray(rawLyrics) || rawLyrics.length === 0) return rawLyrics;

                    const consolidated = [];
                    let i = 0;

                    while (i < rawLyrics.length) {
                        const item = rawLyrics[i];
                        if (!Array.isArray(item)) {
                            consolidated.push(item);
                            i++;
                            continue;
                        }

                        const ts = item[0];
                        const lineText = (item[1] || '').trim();
                        const existingWords = item[2];

                        if (Array.isArray(existingWords) && existingWords.length > 0) {
                            consolidated.push(item);
                            i++;
                            continue;
                        }

                        let j = i + 1;
                        let accumulated = '';
                        const candidateWords = [];

                        while (j < rawLyrics.length) {
                            const nextItem = rawLyrics[j];
                            if (!Array.isArray(nextItem)) break;

                            const nextWordText = nextItem[1] || '';
                            accumulated += nextWordText;

                            const normLine = lineText.toLowerCase().replace(/[\s\p{P}]/gu, '');
                            const normAcc = accumulated.toLowerCase().replace(/[\s\p{P}]/gu, '');

                            if (!normLine.startsWith(normAcc)) {
                                break;
                            }

                            function parseTs(tStr) {
                                if (!tStr) return 0;
                                const parts = String(tStr).split(':');
                                if (parts.length === 2) {
                                    return parseInt(parts[0], 10) * 60 + parseFloat(parts[1]);
                                }
                                return parseFloat(tStr) || 0;
                            }

                            const wordStart = parseTs(nextItem[0]);
                            candidateWords.push({
                                text: nextWordText,
                                start: wordStart,
                                end: 0
                            });

                            if (normAcc === normLine) {
                                break;
                            }

                            j++;
                        }

                        const normLine = lineText.toLowerCase().replace(/[\s\p{P}]/gu, '');
                        const normAcc = accumulated.toLowerCase().replace(/[\s\p{P}]/gu, '');

                        if (candidateWords.length > 1 && normAcc === normLine) {
                            function parseTs(tStr) {
                                if (!tStr) return 0;
                                const parts = String(tStr).split(':');
                                if (parts.length === 2) {
                                    return parseInt(parts[0], 10) * 60 + parseFloat(parts[1]);
                                }
                                return parseFloat(tStr) || 0;
                            }

                            for (let w = 0; w < candidateWords.length; w++) {
                                if (w + 1 < candidateWords.length) {
                                    candidateWords[w].end = candidateWords[w + 1].start;
                                } else {
                                    const nextLineStart = (j + 1 < rawLyrics.length && rawLyrics[j + 1][0])
                                        ? parseTs(rawLyrics[j + 1][0])
                                        : candidateWords[w].start + 1.0;
                                    candidateWords[w].end = Math.max(candidateWords[w].start + 0.3, nextLineStart);
                                }
                            }

                            consolidated.push([ts, item[1], candidateWords]);
                            i = j + 1;
                        } else {
                            consolidated.push(item);
                            i++;
                        }
                    }

                    return consolidated;
                }

                function parseLyricsfileYaml(yamlStr) {
                    if (!yamlStr || typeof yamlStr !== 'string') return [];
                    const lines = [];
                    const rawLines = yamlStr.split('\n');

                    let currentLine = null;
                    let currentWord = null;
                    let inWords = false;
                    let lineIndent = -1;

                    function cleanVal(v) {
                        if (v == null) return '';
                        let s = String(v).trim();
                        if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
                            s = s.slice(1, -1);
                        }
                        s = s.replace(/''/g, "'");
                        return s;
                    }

                    for (let i = 0; i < rawLines.length; i++) {
                        const raw = rawLines[i];
                        const trimmed = raw.trim();
                        if (!trimmed || trimmed.startsWith('#')) continue;

                        if (trimmed === 'lines:') {
                            inWords = false;
                            currentLine = null;
                            lineIndent = -1;
                            continue;
                        }

                        if (trimmed.startsWith('plain:') || trimmed.startsWith('version:') || trimmed.startsWith('metadata:')) {
                            inWords = false;
                            currentLine = null;
                            lineIndent = -1;
                            continue;
                        }

                        const indent = raw.search(/\S/);

                        if (trimmed === 'words:' || trimmed.startsWith('words:')) {
                            inWords = true;
                            currentWord = null;
                            continue;
                        }

                        if (trimmed.startsWith('-')) {
                            if (inWords && (lineIndent === -1 || indent > lineIndent)) {
                                currentWord = { text: '', start: 0, end: 0 };
                                if (currentLine) {
                                    currentLine.words.push(currentWord);
                                }
                                const rest = trimmed.slice(1).trim();
                                if (rest.startsWith('text:')) {
                                    currentWord.text = cleanVal(rest.slice(5));
                                }
                                continue;
                            }

                            inWords = false;
                            lineIndent = indent;
                            currentLine = { text: '', start_ms: 0, end_ms: 0, words: [] };
                            lines.push(currentLine);
                            currentWord = null;

                            const rest = trimmed.slice(1).trim();
                            if (rest.startsWith('text:')) {
                                currentLine.text = cleanVal(rest.slice(5));
                            }
                            continue;
                        }

                        const colonIdx = trimmed.indexOf(':');
                        if (colonIdx !== -1) {
                            const key = trimmed.slice(0, colonIdx).trim();
                            const val = cleanVal(trimmed.slice(colonIdx + 1));

                            if (inWords && currentWord && (lineIndent === -1 || indent > lineIndent)) {
                                if (key === 'text') {
                                    currentWord.text = val;
                                } else if (key === 'start_ms') {
                                    currentWord.start = parseInt(val, 10) / 1000;
                                } else if (key === 'end_ms') {
                                    currentWord.end = parseInt(val, 10) / 1000;
                                }
                            } else if (currentLine) {
                                if (key === 'text') {
                                    currentLine.text = val;
                                } else if (key === 'start_ms') {
                                    currentLine.start_ms = parseInt(val, 10);
                                } else if (key === 'end_ms') {
                                    currentLine.end_ms = parseInt(val, 10);
                                }
                            }
                        }
                    }

                    lines.forEach(line => {
                        if (line.words && line.words.length > 0) {
                            for (let w = 0; w < line.words.length; w++) {
                                const word = line.words[w];
                                if (!word.end || isNaN(word.end) || word.end <= word.start) {
                                    if (w + 1 < line.words.length && line.words[w + 1].start > word.start) {
                                        word.end = line.words[w + 1].start;
                                    } else if (line.end_ms && line.end_ms / 1000 > word.start) {
                                        word.end = line.end_ms / 1000;
                                    } else {
                                        word.end = word.start + 0.35;
                                    }
                                }
                            }
                        }
                    });

                    const rawMapped = lines.map(line => {
                        const totalSec = (line.start_ms || 0) / 1000;
                        const m = Math.floor(totalSec / 60);
                        const s = (totalSec % 60).toFixed(2);
                        const ts = `${m < 10 ? '0' : ''}${m}:${parseFloat(s) < 10 ? '0' : ''}${s}`;
                        return [ts, line.text || '', line.words || []];
                    });

                    return normalizeWordSyncLyrics(rawMapped);
                }

                function parseLrc(syncedLyrics) {
                    if (!syncedLyrics) return [];
                    const rawLines = syncedLyrics.replaceAll('[', '').split('\n').map(l => l.split(']'));
                    function isValidTimestamp(ts) {
                        return /^\d{2}:\d{2}\.\d{2,3}$/.test(ts);
                    }
                    const sortedLyrics = [];
                    const valid = rawLines.filter(l => l[0] && isValidTimestamp(l[0]));
                    valid.forEach(line => {
                        if (!Array.isArray(line) || line.length < 2) return;
                        const lyricText = line[line.length - 1];
                        const timestamps = line.slice(0, -1);
                        timestamps.forEach(ts => {
                            if (!isValidTimestamp(ts)) return;
                            const idx = sortedLyrics.findIndex(s => ts.localeCompare(s[0]) < 0);
                            if (idx === -1) sortedLyrics.push([ts, lyricText]);
                            else sortedLyrics.splice(idx, 0, [ts, lyricText]);
                        });
                    });
                    return sortedLyrics;
                }

                function getSyncTier(item) {
                    if (!item) return 0;
                    if (item.hasWordSync === true || item.wordSynced === true) return 2;
                    if (typeof item.syncedLyrics === 'string' && item.syncedLyrics.trim().length > 0) return 1;
                    if (item.synced === true) return 1;
                    return 0;
                }

                function sortResultsByDuration(results, videoDuration) {
                    return results.sort((a, b) => {
                        // Priority 1: Sync Tier (Tier 2: Word-synced > Tier 1: Synced > Tier 0: Plain)
                        const aTier = getSyncTier(a);
                        const bTier = getSyncTier(b);
                        if (aTier !== bTier) {
                            return bTier - aTier;
                        }

                        // Priority 2: Within the same tier, sort by duration difference to video length
                        const aDur = typeof a.duration === 'number' && !isNaN(a.duration) ? a.duration : 0;
                        const bDur = typeof b.duration === 'number' && !isNaN(b.duration) ? b.duration : 0;

                        if (videoDuration > 0) {
                            const aDiff = aDur > 0 ? Math.abs(aDur - videoDuration) : 999999;
                            const bDiff = bDur > 0 ? Math.abs(bDur - videoDuration) : 999999;

                            if (Math.abs(aDiff - bDiff) > 2) {
                                return aDiff - bDiff;
                            }
                        }

                        // Priority 3: Fallback within same tier - prefer non-empty plain lyrics
                        const aHasPlain = !!(a.plainLyrics && a.plainLyrics.trim());
                        const bHasPlain = !!(b.plainLyrics && b.plainLyrics.trim());
                        if (aHasPlain && !bHasPlain) return -1;
                        if (!aHasPlain && bHasPlain) return 1;

                        return 0;
                    });
                }

                function populateLyricContainer(lyricContainer, targetLyrics, targetSynced, targetSource, targetProfanity) {
                    lyricElements = [];
                    lyricContainer.innerHTML = '';
                    lyricContainer.setAttribute('data-profanity', targetProfanity);
                    lyricContainer.classList.toggle('unsynced-lyrics', !targetSynced);

                    var localFontSize = clampFontSize(effectiveFontSize || localStorage.getItem('fontSize') || '24px');
                    if (localFontSize) {
                        lyricContainer.style.fontSize = localFontSize;
                    }



                    const pattern = fuzzyProfanityDictionary.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
                    const re = new RegExp(`(${pattern})`, 'giu');

                    const normalizedLyrics = normalizeWordSyncLyrics(targetLyrics || []);
                    var processedLyrics = normalizedLyrics.reduce((acc, item) => {
                        if (Array.isArray(item) ? item.length >= 2 : (item && String(item).trim())) {
                            acc.push(item);
                        }
                        return acc;
                    }, []);

                    processedLyrics.forEach((l) => {
                        var timestamp;
                        var rawText = l;
                        var words = null;
                        if (Array.isArray(l)) {
                            timestamp = l[0];
                            rawText = l[1] ? l[1] : '';
                            words = Array.isArray(l[2]) && l[2].length > 0 ? l[2] : null;
                        }

                        var isBlankInterlude = !rawText || String(rawText).trim() === '' || String(rawText).trim() === '...';
                        var d = document.createElement('span');

                        if (timestamp && targetSynced) {
                            d.setAttribute('data-timestamp', timestamp);
                            d.className = 'lyric-line';
                            d.addEventListener('click', function () {
                                const mElem = document.querySelector(YT_SEL.PLAYER.VIDEO);
                                var curOffset = parseFloat(mElem?.getAttribute('ytf-data-offset')) || 0;
                                const ts = this.getAttribute('data-timestamp');
                                let seconds = 0;
                                if (ts) {
                                    const parts = ts.split(':');
                                    if (parts.length === 2) {
                                        const min = parseInt(parts[0], 10);
                                        const sec = parseFloat(parts[1]) - curOffset;
                                        seconds = min * 60 + sec;
                                    }
                                }
                                if (mElem) mElem.currentTime = seconds;
                            });
                        } else {
                            d.className = targetSynced ? 'lyric-line' : 'lyric-line unsynced-lyric-line';
                        }

                        if (isBlankInterlude && targetSynced) {
                            d.classList.add('am-interlude-line');
                            setSafeHTML(d, `
                                <span class="am-interlude-dots active">
                                    <span class="am-interlude-dot"></span>
                                    <span class="am-interlude-dot"></span>
                                    <span class="am-interlude-dot"></span>
                                </span>
                            `);
                        } else if (words && words.length > 0 && targetSynced) {
                            d.classList.add('has-word-sync');
                            words.forEach(w => {
                                var wordSpan = document.createElement('span');
                                wordSpan.className = 'yf-word yf-word-upcoming';
                                wordSpan.setAttribute('data-start', w.start);
                                wordSpan.setAttribute('data-end', w.end);
                                var wordText = w.text || '';
                                if (lyricContainer.getAttribute('data-profanity') === 'false') {
                                    wordText = String(wordText).replaceAll(re, match => {
                                        if (match.length <= 1) return '*';
                                        return match.charAt(0) + '*'.repeat(match.length - 1);
                                    });
                                }
                                wordSpan.textContent = wordText;
                                d.appendChild(wordSpan);
                            });
                        } else {
                            if (lyricContainer.getAttribute('data-profanity') === 'false') {
                                var replacedLine = String(rawText).replaceAll(re, match => {
                                    if (match.length <= 1) return '*';
                                    return match.charAt(0) + '*'.repeat(match.length - 1);
                                });
                                d.textContent = replacedLine || '...';
                            } else {
                                d.textContent = rawText || '...';
                            }
                        }

                        lyricElements.push(d);
                        lyricContainer.appendChild(d);
                    });

                    if (targetSource) {
                        const upperSource = targetSource.toUpperCase();
                        if (upperSource === 'LRCLIB' || upperSource === 'A2Z') {
                            var creditDiv = document.createElement('div');
                            creditDiv.className = 'yf-source-credit';
                            const providerUrl = upperSource === 'A2Z' ? 'https://www.azlyrics.com' : 'https://lrclib.net';
                            const providerLabel = upperSource === 'A2Z' ? 'AZLyrics' : 'LRCLIB';
                            setSafeHTML(creditDiv, `<span>Lyrics provided by <a href="${providerUrl}" target="_blank" rel="noopener noreferrer" class="yf-source-link">${providerLabel}</a></span>`);
                            creditDiv.addEventListener('click', (e) => e.stopPropagation());
                            lyricContainer.appendChild(creditDiv);
                        }
                    }

                    return processedLyrics;
                }

                let visualizerInitialized = false;

                function renderLyricsView(targetLyrics, targetSynced, targetSource, targetProfanity) {
                    currentLyrics = targetLyrics;
                    currentSynced = targetSynced;
                    currentSource = targetSource;

                    intermediateContainer = document.createElement('div');
                    intermediateContainer.id = 'intermediateContainer';
                    intermediateContainer.className = 'intermediateContainer';

                    var lyricContainer = document.createElement('div');
                    lyricContainer.id = 'lyricContainer';
                    lyricContainer.className = 'lyricContainer lyric sizeM';

                    let bubblesWrapper = document.createElement('div');
                    bubblesWrapper.className = 'bubbles-wrapper';
                    setSafeHTML(bubblesWrapper, `
                        <div id="bubble-1" class="bubble"></div>
                        <div id="bubble-2" class="bubble"></div>
                        <div id="bubble-3" class="bubble"></div>
                    `);

                    var processedLyrics = populateLyricContainer(lyricContainer, targetLyrics, targetSynced, targetSource, targetProfanity);

                    intermediateContainer.appendChild(bubblesWrapper);
                    intermediateContainer.appendChild(lyricContainer);

                    var existingContent = container.querySelector(YTF_SEL.CONTAINER.SWAP_TARGETS);
                    if (existingContent) {
                        container.replaceChild(intermediateContainer, existingContent);
                    } else {
                        container.appendChild(intermediateContainer);
                    }

                    if (!visualizerInitialized) {
                    initVisualizer();
                }

                    const activeMedia = document.querySelector(YT_SEL.PLAYER.VIDEO) || mediaElem;
                    if (targetSynced) {
                        attachLyricsSync(activeMedia, processedLyrics, lyricContainer, lyricElements);
                    } else {
                        detachLyricsSync(activeMedia);
                        lyricContainer.scrollTop = 0;
                    }
                }

                let searchDropdown = null;

                function closeFloatingSearchDropdown() {
                    if (searchDropdown) {
                        searchDropdown.remove();
                        searchDropdown = null;
                    }
                    var inputWrap = container.querySelector('.now-playing-div');
                    if (inputWrap) {
                        inputWrap.classList.remove('dropdown-open');
                    }
                }

                function mountAttachedSearchDropdown(dropdownEl) {
                    var inputWrap = container.querySelector('.now-playing-div');
                    if (!inputWrap) return;
                    dropdownEl.addEventListener('mousedown', (e) => e.stopPropagation());
                    dropdownEl.addEventListener('click', (e) => e.stopPropagation());
                    inputWrap.classList.add('dropdown-open');
                    inputWrap.appendChild(dropdownEl);
                }

                function renderFloatingSearchDropdown(results, query, videoDuration, options) {
                    options = options || {};
                    closeFloatingSearchDropdown();

                    searchDropdown = document.createElement('div');
                    searchDropdown.id = 'yf-search-dropdown';
                    searchDropdown.className = 'yf-search-dropdown';

                    if (options.rateLimited) {
                        var rateLimitDiv = document.createElement('div');
                        rateLimitDiv.className = 'yf-search-status is-rate-limited';
                        const retryMin = (options.retryAfter && !isNaN(options.retryAfter)) ? parseInt(options.retryAfter, 10) : 1;
                        setSafeHTML(rateLimitDiv, `
                            <svg class="yf-search-status-icon yf-search-rate-limit-icon" viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/>
                            </svg>
                            <span class="yf-search-status-title">Retry after : ${retryMin} min</span>
                        `);
                        searchDropdown.appendChild(rateLimitDiv);
                    } else if (!results || results.length === 0) {
                        var noResDiv = document.createElement('div');
                        noResDiv.className = 'yf-search-status';
                        setSafeHTML(noResDiv, `
                            <span class="yf-search-status-title">No Lyrics Found</span>
                            <span class="yf-search-status-hint">Format: song name - artist</span>
                        `);
                        searchDropdown.appendChild(noResDiv);
                    } else {
                        var listDiv = document.createElement('div');
                        listDiv.className = 'yf-search-dropdown-list';

                        results.forEach((item, index) => {
                            var row = document.createElement('div');
                            row.className = 'yf-search-result-item';
                            row.setAttribute('data-index', index);

                            var infoDiv = document.createElement('div');
                            infoDiv.className = 'yf-result-info';

                            var titleSpan = document.createElement('div');
                            titleSpan.className = 'yf-result-title';
                            titleSpan.textContent = item.trackName || 'Unknown Title';

                            var artistSpan = document.createElement('div');
                            artistSpan.className = 'yf-result-artist';
                            const artistText = [item.artistName, item.albumName].filter(Boolean).join(' • ');
                            artistSpan.textContent = artistText || 'Unknown Artist';

                            infoDiv.appendChild(titleSpan);
                            infoDiv.appendChild(artistSpan);

                            var metaDiv = document.createElement('div');
                            metaDiv.className = 'yf-result-meta';

                            if (item.source === 'A2Z') {
                                var a2zBadge = document.createElement('span');
                                a2zBadge.className = 'yf-plain-badge yf-a2z-badge';
                                a2zBadge.title = 'Plain lyrics from AZLyrics';
                                a2zBadge.textContent = 'A2Z';
                                metaDiv.appendChild(a2zBadge);
                            } else if (item.hasWordSync === true || item.wordSynced === true) {
                                var wsBadge = document.createElement('span');
                                wsBadge.className = 'yf-wordsync-badge';
                                wsBadge.title = 'Word-by-word synced lyrics';
                                setSafeHTML(wsBadge, `
                                    <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
                                        <path d="M12 2l2.4 7.4h7.6l-6.2 4.5 2.4 7.4-6.2-4.5-6.2 4.5 2.4-7.4-6.2-4.5h7.6z"/>
                                    </svg>
                                    <span>Word Synced</span>
                                `);
                                metaDiv.appendChild(wsBadge);
                            } else if (item.syncedLyrics && item.syncedLyrics.trim()) {
                                var syncedBadge = document.createElement('span');
                                syncedBadge.className = 'yf-synced-badge';
                                syncedBadge.title = 'Time-synced lyrics';
                                setSafeHTML(syncedBadge, `
                                    <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
                                        <path d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z"/>
                                    </svg>
                                    <span>Synced</span>
                                `);
                                metaDiv.appendChild(syncedBadge);
                            } else {
                                var plainBadge = document.createElement('span');
                                plainBadge.className = 'yf-plain-badge';
                                plainBadge.title = 'Plain text lyrics';
                                plainBadge.textContent = 'Plain';
                                metaDiv.appendChild(plainBadge);
                            }

                            if (item.duration && item.duration > 0) {
                                var durationSpan = document.createElement('span');
                                durationSpan.className = 'yf-result-duration';
                                durationSpan.textContent = formatDuration(item.duration);
                                metaDiv.appendChild(durationSpan);
                            }

                            row.appendChild(infoDiv);
                            row.appendChild(metaDiv);

                            row.addEventListener('click', (e) => {
                                e.stopPropagation();
                                selectTrack(item);
                            });

                            listDiv.appendChild(row);
                        });

                        searchDropdown.appendChild(listDiv);
                    }

                    mountAttachedSearchDropdown(searchDropdown);
                }

                function selectTrack(item) {
                    closeFloatingSearchDropdown();

                    const chosenTitle = `${item.trackName}${item.artistName ? ' - ' + item.artistName : ''}`;
                    const selectedSource = item.source || 'LRCLIB';
                    if (npt) {
                        npt.value = chosenTitle;
                        npt.setAttribute('data-current-title', chosenTitle);
                        npt.placeholder = 'song - artist';
                    }

                    function applySelectedLyrics(chosenLyrics, isSynced, isWordSync) {
                        const currentUid = container.getAttribute('data-uid') || uid;
                        const currentOffset = parseFloat(mediaElem?.getAttribute('ytf-data-offset')) || 0;
                        if (currentUid) {
                            chrome.runtime.sendMessage({
                                type: 'SAVE_SELECTED_LYRICS',
                                uid: currentUid,
                                data: {
                                    lyrics: chosenLyrics,
                                    title: chosenTitle,
                                    synced: isSynced,
                                    hasWordSync: isWordSync,
                                    wordSynced: isWordSync,
                                    source: selectedSource,
                                    offset: currentOffset
                                }
                            });
                        }

                        currentLyrics = chosenLyrics;
                        currentSynced = isSynced;
                        currentSource = selectedSource;

                        // Explicit user track selection: clear manual collapse for this video and open container
                        container.removeAttribute('data-manually-closed-uid');
                        try {
                            sessionStorage.removeItem('ytf-manually-closed-uid');
                        } catch (e) {}

                        if (container.classList.contains(YTF_SEL.CONTAINER.COLLAPSED_CLASS)) {
                            openContainer();
                        }

                        const existingIntermediate = container.querySelector(YTF_SEL.CONTAINER.INTERMEDIATE);
                        const notFoundElem = container.querySelector(YTF_SEL.CONTAINER.NOT_FOUND);

                        if (!existingIntermediate || notFoundElem) {
                            // Container was Not Found; swap it to intermediate container with lyrics
                            renderLyricsView(chosenLyrics, isSynced, selectedSource, profanityCheck);
                        } else {
                            // Update lyrics inside the existing lyricContainer in place and keep visualizer & theme synced
                            var lyricContainer = existingIntermediate.querySelector(YTF_SEL.CONTAINER.LYRIC_CONTAINER);
                            if (lyricContainer) {
                                const activeMedia = document.querySelector(YT_SEL.PLAYER.VIDEO) || mediaElem;
                                detachLyricsSync(activeMedia);
                                var processedLyrics = populateLyricContainer(lyricContainer, chosenLyrics, isSynced, selectedSource, profanityCheck);
                                if (!visualizerInitialized) {
                    initVisualizer();
                }
                                if (isSynced) {
                                    attachLyricsSync(activeMedia, processedLyrics, lyricContainer, lyricElements);
                                } else {
                                    lyricContainer.scrollTop = 0;
                                }
                            } else {
                                renderLyricsView(chosenLyrics, isSynced, selectedSource, profanityCheck);
                            }
                        }
                    }

                    const isWordSync = Boolean(item.hasWordSync === true || item.wordSynced === true);
                    if (isWordSync) {
                        if (item.lyricsfile) {
                            const parsed = parseLyricsfileYaml(item.lyricsfile);
                            applySelectedLyrics(parsed.length > 0 ? parsed : parseLrc(item.syncedLyrics), true, parsed.length > 0);
                        } else if (item.id) {
                            chrome.runtime.sendMessage({ type: 'FETCH_LRCLIB_RECORD', id: item.id }, (resp) => {
                                if (resp && resp.rateLimited) {
                                    const retryMin = resp.retryAfter ? parseInt(resp.retryAfter, 10) : 1;
                                    clientRateLimitUntil = Date.now() + (retryMin * 60 * 1000);
                                    renderFloatingSearchDropdown([], '', 0, { rateLimited: true, retryAfter: retryMin });
                                    return;
                                }
                                if (resp && resp.success && resp.record && resp.record.lyricsfile) {
                                    const parsed = parseLyricsfileYaml(resp.record.lyricsfile);
                                    applySelectedLyrics(parsed.length > 0 ? parsed : parseLrc(item.syncedLyrics), true, parsed.length > 0);
                                } else if (item.syncedLyrics && item.syncedLyrics.trim()) {
                                    applySelectedLyrics(parseLrc(item.syncedLyrics), true, false);
                                } else {
                                    applySelectedLyrics((item.plainLyrics || '').split('\n'), false, false);
                                }
                            });
                        } else if (item.syncedLyrics && item.syncedLyrics.trim()) {
                            applySelectedLyrics(parseLrc(item.syncedLyrics), true, false);
                        } else {
                            applySelectedLyrics((item.plainLyrics || '').split('\n'), false, false);
                        }
                    } else if (item.syncedLyrics && item.syncedLyrics.trim()) {
                        applySelectedLyrics(parseLrc(item.syncedLyrics), true, false);
                    } else if (item.plainLyrics && item.plainLyrics.trim()) {
                        applySelectedLyrics(item.plainLyrics.split('\n'), false, false);
                    } else {
                        applySelectedLyrics(['[No lyrics available for this track]'], false, false);
                    }
                }

                let clientRateLimitUntil = 0;
                container._tabSearchCache = container._tabSearchCache || new Map();

                function performSearch(query) {
                    if (!query) return;

                    const now = Date.now();
                    if (clientRateLimitUntil > now) {
                        const remainingMin = Math.max(1, Math.ceil((clientRateLimitUntil - now) / 60000));
                        renderFloatingSearchDropdown([], query, 0, { rateLimited: true, retryAfter: remainingMin });
                        return;
                    }

                    const videoElem = document.querySelector(YT_SEL.PLAYER.VIDEO);
                    const videoDuration = (videoElem && !isNaN(videoElem.duration) && videoElem.duration > 0)
                        ? videoElem.duration
                        : 0;

                    const cacheKey = (query || '').trim().toLowerCase().replace(/\s+/g, ' ');
                    const cachedEntry = container._tabSearchCache.get(cacheKey);

                    container.removeAttribute('data-manually-closed-uid');
                    try {
                        sessionStorage.removeItem('ytf-manually-closed-uid');
                    } catch (e) {}

                    openContainer();

                    // Check in-memory tab search cache (valid for duration of the song, min 240s)
                    if (cachedEntry && now < cachedEntry.expiry) {
                        const sorted = sortResultsByDuration([...cachedEntry.results], videoDuration);
                        renderFloatingSearchDropdown(sorted, query, videoDuration);
                        return;
                    }

                    var progressbar = container.querySelector(YTF_SEL.HEADER.PROGRESS_BAR);
                    if (progressbar) {
                        progressbar.classList.remove("no-animate");
                        progressbar.classList.add("pure-material-progress-linear");
                        progressbar.style.visibility = "visible";
                        progressbar.style.opacity = "1";
                    }

                    closeFloatingSearchDropdown();

                    searchDropdown = document.createElement('div');
                    searchDropdown.id = 'yf-search-dropdown';
                    searchDropdown.className = 'yf-search-dropdown';
                    setSafeHTML(searchDropdown, `
                        <div class="yf-search-status is-loading">
                            <div class="yf-search-spinner"></div>
                            <span class="yf-search-status-text">Searching...</span>
                        </div>
                    `);
                    mountAttachedSearchDropdown(searchDropdown);

                    chrome.runtime.sendMessage({ type: 'SEARCH_LRCLIB', val: query }, (response) => {
                        if (progressbar) {
                            progressbar.classList.remove("pure-material-progress-linear");
                            progressbar.classList.add("no-animate");
                            progressbar.style.visibility = "hidden";
                            progressbar.style.opacity = "0";
                        }

                        if (response && response.rateLimited) {
                            const retryMin = response.retryAfter ? parseInt(response.retryAfter, 10) : 1;
                            clientRateLimitUntil = Date.now() + (retryMin * 60 * 1000);
                            renderFloatingSearchDropdown([], query, 0, { rateLimited: true, retryAfter: retryMin });
                            return;
                        }

                        if (!response || !response.success || !response.results || response.results.length === 0) {
                            renderFloatingSearchDropdown([], query, 0);
                            return;
                        }

                        clientRateLimitUntil = 0;

                        // Cache search results in memory for the duration of the song (at least 240s / 4 minutes)
                        const songTtlMs = Math.max(videoDuration * 1000, 240000);
                        container._tabSearchCache.set(cacheKey, {
                            results: response.results,
                            expiry: Date.now() + songTtlMs
                        });

                        const sorted = sortResultsByDuration(response.results, videoDuration);
                        renderFloatingSearchDropdown(sorted, query, videoDuration);
                    });
                }

                // Global listener to close search dropdown when clicking outside (bound once)
                if (container._outsideClickHandler) {
                    document.removeEventListener('mousedown', container._outsideClickHandler);
                }
                container._outsideClickHandler = (e) => {
                    if (searchDropdown && !searchDropdown.contains(e.target)) {
                        const inputWrap = container.querySelector('.now-playing-div');
                        const searchBtnElem = container.querySelector(YTF_SEL.HEADER.SEARCH_BTN);
                        if (inputWrap && inputWrap.contains(e.target)) return;
                        if (searchBtnElem && searchBtnElem.contains(e.target)) return;
                        closeFloatingSearchDropdown();
                    }
                };
                document.addEventListener('mousedown', container._outsideClickHandler);

                container._performSearch = performSearch;
                container._closeSearchResults = closeFloatingSearchDropdown;

                const hasLyrics = (message === 'OK' && lyrics && lyrics.length > 0);
                const activeUid = uid || container.getAttribute('data-uid') || (new URL(window.location.href)).searchParams.get('v');
                const manuallyClosedUid = container.getAttribute('data-manually-closed-uid') || (function () {
                    try { return sessionStorage.getItem('ytf-manually-closed-uid'); } catch (err) { return null; }
                })();
                const isManuallyClosedForThisVideo = Boolean(activeUid && manuallyClosedUid === activeUid);

                if (hasLyrics) {
                    if (!wasAlreadyRendered) {
                        container.setAttribute('data-uid', uid);
                        renderLyricsView(lyrics, synced, source, profanityCheck);
                    }

                    if (isYtMusic) {
                        if (window.__ytfLyricsTabObserver) {
                            window.__ytfLyricsTabObserver.disconnect();
                            window.__ytfLyricsTabObserver = null;
                        }
                        const switchLyricsTab = () => {
                            const tabs = Array.from(document.querySelectorAll('ytmusic-player-page tp-yt-paper-tab.tab-header, ytmusic-player-page tp-yt-paper-tab, ytmusic-player-page [role="tab"]'));
                            const lyricsTab = tabs.find(t => t.textContent?.trim().toLowerCase().includes('lyrics'));
                            if (lyricsTab && !lyricsTab.classList.contains('iron-selected') && lyricsTab.getAttribute('aria-selected') !== 'true') {
                                lyricsTab.click();
                                return true;
                            }
                            return Boolean(lyricsTab && (lyricsTab.classList.contains('iron-selected') || lyricsTab.getAttribute('aria-selected') === 'true'));
                        };
                        if (!switchLyricsTab()) {
                            const playerPage = document.querySelector('ytmusic-player-page') || document.body;
                            const tabObserver = new MutationObserver(() => {
                                if (switchLyricsTab()) {
                                    tabObserver.disconnect();
                                    if (window.__ytfLyricsTabObserver === tabObserver) {
                                        window.__ytfLyricsTabObserver = null;
                                    }
                                }
                            });
                            tabObserver.observe(playerPage, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'aria-selected'] });
                            window.__ytfLyricsTabObserver = tabObserver;
                        }
                    }

                    // Opens up when lyrics is found and container is closed, unless closed manually by user
                    if (!isManuallyClosedForThisVideo) {
                        if (container.classList.contains(YTF_SEL.CONTAINER.COLLAPSED_CLASS)) {
                            openContainer();
                        }
                    }
                } else if (message === 'NOK') {
                    container.setAttribute('data-uid', uid);

                    var notFoundDiv = document.createElement('div');
                    notFoundDiv.id = 'notFound';
                    notFoundDiv.className = 'not-found' + (isRateLimited ? ' is-rate-limited' : '');

                    var notFoundIcon = document.createElement('div');
                    notFoundIcon.className = 'not-found-icon';
                    setSafeHTML(notFoundIcon, isRateLimited ? `
                        <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
                            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/>
                        </svg>
                    ` : `
                        <svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor">
                            <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
                        </svg>
                    `);

                    var notFoundTitle = document.createElement('span');
                    notFoundTitle.className = 'not-found-title';
                    notFoundTitle.textContent = isRateLimited
                        ? `Retry after : ${rateLimitRetryAfter || 1} min`
                        : 'No Lyrics Available';

                    var notFoundSub = document.createElement('span');
                    notFoundSub.className = 'not-found-subtext';
                    notFoundSub.textContent = isRateLimited
                        ? 'LRCLIB service is temporarily unavailable'
                        : 'Use the search bar above to look up lyrics';

                    notFoundDiv.appendChild(notFoundIcon);
                    notFoundDiv.appendChild(notFoundTitle);
                    notFoundDiv.appendChild(notFoundSub);

                    var existingContent = container.querySelector(YTF_SEL.CONTAINER.SWAP_TARGETS);
                    if (existingContent) {
                        container.replaceChild(notFoundDiv, existingContent);
                    } else {
                        container.appendChild(notFoundDiv);
                    }
                    detachLyricsSync(mediaElem);

                    // Container remains closed if video is not a music video or closed manually
                    if (!isMusic || isManuallyClosedForThisVideo) {
                        if (!container.classList.contains(YTF_SEL.CONTAINER.COLLAPSED_CLASS)) {
                            closeContainer();
                        }
                    }
                } else {
                    container.removeAttribute('data-uid');

                    var c = container;
                    var lc = c?.querySelector(YTF_SEL.CONTAINER.LYRIC_CONTAINER);
                    if (lc && c) {
                        c.removeChild(c.lastChild);
                    }
                    detachLyricsSync(mediaElem);

                    if (!isMusic || isManuallyClosedForThisVideo) {
                        closeContainer();
                    }
                }

                var progressbar = container.querySelector(YTF_SEL.HEADER.PROGRESS_BAR);
                if (progressbar) {
                    progressbar.classList.remove("pure-material-progress-linear");
                    progressbar.classList.add("no-animate");
                    progressbar.style.visibility = "hidden";
                    progressbar.style.opacity = "0";
                }

                function timestampToSeconds(ts) {
                    const match = ts.match(/^(\d{1,2}):(\d{1,2})\.(\d{2,3})$/);
                    if (!match) return 0;
                    const [, min, sec, ms] = match;
                    return parseInt(min, 10) * 60 + parseInt(sec, 10) + parseInt(ms, 10) / Math.pow(10, ms.length);
                }

                function findActiveLyricIndex(lyricsArr, currentTime, offset) {
                    if (!lyricsArr || lyricsArr.length === 0) return 0;
                    const effOffset = offset ? offset : 0;
                    let left = 0, right = lyricsArr.length - 1, result = -1;
                    while (left <= right) {
                        const mid = Math.floor((left + right) / 2);
                        const lyricTime = timestampToSeconds(lyricsArr[mid][0]) - effOffset;
                        if (lyricTime <= currentTime) {
                            result = mid;
                            left = mid + 1;
                        } else {
                            right = mid - 1;
                        }
                    }
                    if (result === -1) return 0;
                    return result;
                }

                var currentLyricIndex = -1;
                var currentActiveElement;

                function updateWordSyncLine(lineEl, currentTime, offset) {
                    if (!lineEl || !lineEl.classList.contains('has-word-sync')) return;
                    const wordSpans = lineEl._cachedWords || (lineEl._cachedWords = lineEl.querySelectorAll('.yf-word'));
                    for (let i = 0; i < wordSpans.length; i++) {
                        const wSpan = wordSpans[i];
                        const wStart = (wSpan._wStart !== undefined ? wSpan._wStart : (wSpan._wStart = parseFloat(wSpan.getAttribute('data-start')) || 0)) - offset;
                        const wEnd = (wSpan._wEnd !== undefined ? wSpan._wEnd : (wSpan._wEnd = parseFloat(wSpan.getAttribute('data-end')) || 0)) - offset;
                        if (currentTime >= wEnd) {
                            if (wSpan.className !== 'yf-word yf-word-sung') {
                                wSpan.className = 'yf-word yf-word-sung';
                                wSpan.style.removeProperty('--yf-word-fill');
                            }
                        } else if (currentTime >= wStart && currentTime < wEnd) {
                            if (wSpan.className !== 'yf-word yf-word-current') {
                                wSpan.className = 'yf-word yf-word-current';
                            }
                            const dur = Math.max(0.02, wEnd - wStart);
                            const pct = Math.min(100, Math.max(0, ((currentTime - wStart) / dur) * 100));
                            wSpan.style.setProperty('--yf-word-fill', pct.toFixed(1) + '%');
                        } else {
                            if (wSpan.className !== 'yf-word yf-word-upcoming') {
                                wSpan.className = 'yf-word yf-word-upcoming';
                                wSpan.style.removeProperty('--yf-word-fill');
                            }
                        }
                    }
                }

                function syncLyricsDisplay(lyricsArr, currentTime, offset, lyricElements, immediate = false) {
                    if (!lyricsArr || lyricsArr.length === 0 || !lyricElements || lyricElements.length === 0) return;
                    const activeIdx = findActiveLyricIndex(lyricsArr, currentTime, offset);
                    const el = lyricElements[activeIdx];

                    // Sequential 3-dot equalizer progress during instrumental interludes
                    if (el && el.classList.contains('am-interlude-line')) {
                        const startT = timestampToSeconds(lyricsArr[activeIdx][0]) - offset;
                        const endT = (activeIdx + 1 < lyricsArr.length)
                            ? timestampToSeconds(lyricsArr[activeIdx + 1][0]) - offset
                            : startT + 4;
                        const duration = Math.max(endT - startT, 0.5);
                        const progress = Math.min(Math.max((currentTime - startT) / duration, 0), 1);

                        const dotsWrap = el.querySelector('.am-interlude-dots');
                        const dots = el.querySelectorAll('.am-interlude-dot');
                        if (dots.length === 3) {
                            dots[0].classList.toggle('lit', progress >= 0.05);
                            dots[1].classList.toggle('lit', progress >= 0.36);
                            dots[2].classList.toggle('lit', progress >= 0.68);
                            if (dotsWrap) dotsWrap.classList.toggle('pulsing', progress >= 0.68);
                        }
                    }

                    // Real-time word-level progressive sweep for active line
                    if (el && el.classList.contains('has-word-sync')) {
                        updateWordSyncLine(el, currentTime, offset);
                    }

                    if (currentLyricIndex !== activeIdx || immediate) {
                        // Ensure all words on lines prior to activeIdx remain permanently highlighted in white
                        if (lyricElements) {
                            for (let l = 0; l < lyricElements.length; l++) {
                                const lineEl = lyricElements[l];
                                if (!lineEl || !lineEl.classList.contains('has-word-sync') || l === activeIdx) continue;
                                const words = lineEl._cachedWords || (lineEl._cachedWords = lineEl.querySelectorAll('.yf-word'));
                                if (l < activeIdx) {
                                    for (let w = 0; w < words.length; w++) {
                                        if (words[w].className !== 'yf-word yf-word-sung') {
                                            words[w].className = 'yf-word yf-word-sung';
                                            words[w].style.removeProperty('--yf-word-fill');
                                        }
                                    }
                                } else {
                                    for (let w = 0; w < words.length; w++) {
                                        if (words[w].className !== 'yf-word yf-word-upcoming') {
                                            words[w].className = 'yf-word yf-word-upcoming';
                                            words[w].style.removeProperty('--yf-word-fill');
                                        }
                                    }
                                }
                            }
                        }

                        if (currentActiveElement && currentActiveElement !== el) {
                            currentActiveElement.classList.remove('active-lyric');
                            const oldDots = currentActiveElement.querySelectorAll('.am-interlude-dot');
                            oldDots.forEach(d => d.classList.remove('lit'));
                        }
                        if (immediate && el?.parentElement) {
                            const prevActives = el.parentElement.querySelectorAll('.active-lyric');
                            prevActives.forEach(prev => {
                                if (prev !== el) prev.classList.remove('active-lyric');
                            });
                        }
                        currentLyricIndex = activeIdx;
                        currentActiveElement = el;
                        if (el) el.classList.add('active-lyric');

                        const parent = el?.parentElement;
                        if (parent && parent.classList.contains('lyricContainer')) {
                            const elOffsetTop = el.offsetTop;
                            const parentHeight = parent.clientHeight;
                            const scrollPosition = Math.max(0, elOffsetTop - (parentHeight * 0.25));

                            parent.scrollTo({
                                top: scrollPosition,
                                behavior: immediate ? 'auto' : 'smooth'
                            });
                        } else if (el) {
                            el.scrollIntoView({ behavior: immediate ? 'auto' : 'smooth', block: 'start' });
                        }
                    }
                }

                function attachLyricsSync(mediaElem, lyricsArr, lyricsContainer, lyricElements) {
                    if (!mediaElem || !lyricsArr || !lyricsContainer) return;
                    detachLyricsSync(mediaElem);

                    // Reset cached active lyric state so newly selected/rendered lyrics always highlight immediately
                    currentLyricIndex = -1;
                    currentActiveElement = null;

                    let isLyricsVisible = true;
                    let wordRafId = null;

                    const stopWordSyncRaf = () => {
                        if (wordRafId !== null) {
                            cancelAnimationFrame(wordRafId);
                            wordRafId = null;
                        }
                    };

                    const tickWordSyncRaf = () => {
                        wordRafId = null;
                        if (
                            !mediaElem ||
                            mediaElem.paused ||
                            !isLyricsVisible ||
                            document.hidden ||
                            container.classList.contains(YTF_SEL.CONTAINER.COLLAPSED_CLASS) ||
                            !currentActiveElement ||
                            !currentActiveElement.classList.contains('has-word-sync')
                        ) {
                            return;
                        }
                        var offset = parseFloat(mediaElem.getAttribute('ytf-data-offset')) || 0;
                        updateWordSyncLine(currentActiveElement, mediaElem.currentTime, offset);
                        wordRafId = requestAnimationFrame(tickWordSyncRaf);
                    };

                    const startWordSyncRaf = () => {
                        if (
                            wordRafId === null &&
                            mediaElem &&
                            !mediaElem.paused &&
                            isLyricsVisible &&
                            !document.hidden &&
                            !container.classList.contains(YTF_SEL.CONTAINER.COLLAPSED_CLASS) &&
                            currentActiveElement &&
                            currentActiveElement.classList.contains('has-word-sync')
                        ) {
                            wordRafId = requestAnimationFrame(tickWordSyncRaf);
                        }
                    };

                    mediaElem._stopWordSyncRaf = stopWordSyncRaf;

                    const lyricsObserver = new IntersectionObserver((entries) => {
                        const wasVisible = isLyricsVisible;
                        isLyricsVisible = entries[0]?.isIntersecting ?? false;

                        if (isLyricsVisible && !wasVisible && mediaElem) {
                            var offset = parseFloat(mediaElem.getAttribute('ytf-data-offset')) || 0;
                            syncLyricsDisplay(lyricsArr, mediaElem.currentTime, offset, lyricElements, true);
                            startWordSyncRaf();
                        } else if (!isLyricsVisible) {
                            stopWordSyncRaf();
                        }
                    }, { threshold: 0.01 });

                    lyricsObserver.observe(lyricsContainer);
                    mediaElem._lyricsObserver = lyricsObserver;

                    const onVisibilityChange = () => {
                        if (!document.hidden && isLyricsVisible && mediaElem) {
                            var offset = parseFloat(mediaElem.getAttribute('ytf-data-offset')) || 0;
                            syncLyricsDisplay(lyricsArr, mediaElem.currentTime, offset, lyricElements, true);
                            startWordSyncRaf();
                        } else {
                            stopWordSyncRaf();
                        }
                    };
                    document.addEventListener('visibilitychange', onVisibilityChange);
                    mediaElem._lyricsVisibilityChange = onVisibilityChange;

                    mediaElem._syncCurrentLyric = function (immediate = true) {
                        if (!mediaElem || !lyricsArr || !lyricElements || lyricElements.length === 0) return;
                        var offset = parseFloat(mediaElem.getAttribute('ytf-data-offset')) || 0;
                        syncLyricsDisplay(lyricsArr, mediaElem.currentTime, offset, lyricElements, immediate);
                        startWordSyncRaf();
                    };

                    mediaElem._lyricsSyncHandler = function () {
                        if (!isLyricsVisible || document.hidden || container.classList.contains(YTF_SEL.CONTAINER.COLLAPSED_CLASS)) return;
                        var offset = parseFloat(mediaElem.getAttribute('ytf-data-offset')) || 0;
                        syncLyricsDisplay(lyricsArr, mediaElem.currentTime, offset, lyricElements);
                        startWordSyncRaf();
                    };
                    mediaElem._lyricsPlayHandler = () => startWordSyncRaf();
                    mediaElem._lyricsPauseHandler = () => stopWordSyncRaf();

                    mediaElem.addEventListener('timeupdate', mediaElem._lyricsSyncHandler);
                    mediaElem.addEventListener('play', mediaElem._lyricsPlayHandler);
                    mediaElem.addEventListener('playing', mediaElem._lyricsPlayHandler);
                    mediaElem.addEventListener('pause', mediaElem._lyricsPauseHandler);
                    mediaElem.addEventListener('ended', mediaElem._lyricsPauseHandler);

                    // Highlight and scroll to the nearest active lyric immediately and after layout settles
                    if (!container.classList.contains(YTF_SEL.CONTAINER.COLLAPSED_CLASS)) {
                        mediaElem._syncCurrentLyric(true);
                        requestAnimationFrame(() => {
                            if (typeof mediaElem._syncCurrentLyric === 'function') {
                                mediaElem._syncCurrentLyric(true);
                            }
                            setTimeout(() => {
                                if (typeof mediaElem._syncCurrentLyric === 'function') {
                                    mediaElem._syncCurrentLyric(true);
                                }
                            }, 50);
                        });
                    }
                }

                function detachLyricsSync(mediaElem) {
                    if (mediaElem) {
                        if (typeof mediaElem._stopWordSyncRaf === 'function') {
                            mediaElem._stopWordSyncRaf();
                            delete mediaElem._stopWordSyncRaf;
                        }
                        if (mediaElem._lyricsObserver) {
                            mediaElem._lyricsObserver.disconnect();
                            delete mediaElem._lyricsObserver;
                        }
                        if (mediaElem._lyricsVisibilityChange) {
                            document.removeEventListener('visibilitychange', mediaElem._lyricsVisibilityChange);
                            delete mediaElem._lyricsVisibilityChange;
                        }
                        if (mediaElem._lyricsSyncHandler) {
                            mediaElem.removeEventListener('timeupdate', mediaElem._lyricsSyncHandler);
                            delete mediaElem._lyricsSyncHandler;
                        }
                        if (mediaElem._lyricsPlayHandler) {
                            mediaElem.removeEventListener('play', mediaElem._lyricsPlayHandler);
                            mediaElem.removeEventListener('playing', mediaElem._lyricsPlayHandler);
                            delete mediaElem._lyricsPlayHandler;
                        }
                        if (mediaElem._lyricsPauseHandler) {
                            mediaElem.removeEventListener('pause', mediaElem._lyricsPauseHandler);
                            mediaElem.removeEventListener('ended', mediaElem._lyricsPauseHandler);
                            delete mediaElem._lyricsPauseHandler;
                        }
                        if (mediaElem._syncCurrentLyric) {
                            delete mediaElem._syncCurrentLyric;
                        }
                    }
                }

                function isYouTubeDarkMode() {
                    const htmlEl = document.documentElement;
                    if (htmlEl.hasAttribute('dark')) {
                        const attr = htmlEl.getAttribute('dark');
                        if (attr !== 'false') return true;
                    }
                    const ytdApp = document.querySelector('ytd-app');
                    if (ytdApp && ytdApp.hasAttribute('dark') && ytdApp.getAttribute('dark') !== 'false') {
                        return true;
                    }
                    try {
                        const bg = getComputedStyle(ytdApp || htmlEl).backgroundColor;
                        const m = bg && bg.match(/\d+/g);
                        if (m && m.length >= 3) {
                            const lum = (0.299 * Number(m[0])) + (0.587 * Number(m[1])) + (0.114 * Number(m[2]));
                            if (lum > 0 || bg.includes('0, 0, 0') || bg.includes('15, 15, 15')) {
                                return lum < 128;
                            }
                        }
                    } catch (e) {}
                    return false;
                }

                function syncContainerTheme() {
                    const isDark = isYouTubeDarkMode();
                    if (container) {
                        container.setAttribute('data-theme', isDark ? 'dark' : 'light');
                    }
                    return isDark;
                }

                function initVisualizer() {
                    visualizerInitialized = true;
                    if (typeof window.__ytfVisualizerCleanup === 'function') {
                        window.__ytfVisualizerCleanup();
                    }

                    syncContainerTheme();

                    const wrapper = container ? container.querySelector(YTF_SEL.VISUALIZER.BUBBLES_WRAPPER) : document.querySelector(YTF_SEL.VISUALIZER.BUBBLES_WRAPPER);
                    if (!wrapper) {
                        const themeOnlyObserver = new MutationObserver(() => {
                            syncContainerTheme();
                        });
                        themeOnlyObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['dark', 'style', 'class'] });
                        window.__ytfVisualizerCleanup = () => {
                            themeOnlyObserver.disconnect();
                        };
                        return;
                    }

                    const bubbles = YTF_SEL.VISUALIZER.BUBBLE_IDS.map(id => wrapper.querySelector('#' + id));
                    if (!bubbles[0] || !bubbles[1] || !bubbles[2]) return;

                    const applyBubbleThemes = () => {
                        syncContainerTheme();
                    };

                    applyBubbleThemes();

                    const defaultBubblePalette = ['rgb(123, 104, 238)', 'rgb(255, 107, 107)', 'rgb(78, 205, 196)'];
                    const setBubblePalette = (colors) => {
                        if (!container) return;
                        const palette = Array.isArray(colors) && colors.length > 0 ? colors : defaultBubblePalette;
                        requestAnimationFrame(() => {
                            container.style.setProperty('--yf-bubble-1', palette[0] || defaultBubblePalette[0]);
                            container.style.setProperty('--yf-bubble-2', palette[1] || palette[0] || defaultBubblePalette[1]);
                            container.style.setProperty('--yf-bubble-3', palette[2] || palette[1] || palette[0] || defaultBubblePalette[2]);
                        });
                    };

                    // Reset to default colors first so transitions animate smoothly between songs
                    setBubblePalette(defaultBubblePalette);

                    let albumArtObserver = null;
                    let lastAppliedArtUrl = '';

                    const isExcludedArtImg = (img) => {
                        const sec = img.closest('yt-video-attributes-section-view-model, ytd-horizontal-card-list-renderer');
                        if (!sec) return false;
                        const header = sec.querySelector(
                            YT_SEL.METADATA.SECTION_HEADER_TITLE || '.videoAttributesSectionViewModelTitle, .yt-video-attributes-section-view-model__title, #header-container #title, h3, h2, #title'
                        )?.textContent?.trim()?.toLowerCase() || '';
                        return header.includes('people') || header.includes('cast') || header.includes('game') || header.includes('place') || header.includes('creator');
                    };

                    const findDescriptionAlbumArtUrl = () => {
                        if (isYtMusic) {
                            const ytmImg = document.querySelector('ytmusic-player-bar img.image, #song-image img');
                            return ytmImg?.currentSrc || ytmImg?.src || '';
                        }
                        const wf = document.querySelector('ytd-watch-flexy:not([hidden])');
                        if (!wf) return '';
                        const wfSelectors = [
                            'ytd-structured-description-content-renderer yt-hero-card-background-view-model img',
                            'ytd-structured-description-content-renderer .ytHeroCardBackgroundViewModelHost img',
                            'ytd-video-description-music-section-renderer img',
                            'yt-video-attribute-view-model img',
                            '.yt-video-attribute-view-model__hero-section img'
                        ];
                        for (const sel of wfSelectors) {
                            const imgs = wf.querySelectorAll(sel);
                            for (const img of imgs) {
                                if (isExcludedArtImg(img)) continue;
                                const src = img.currentSrc || img.src || '';
                                if (src && !src.startsWith('data:')) {
                                    return src;
                                }
                            }
                        }
                        const popupImg = document.querySelector('ytd-popup-container .ytListItemViewModelInPopup img.ytListItemViewModelImage');
                        const popupSrc = popupImg?.currentSrc || popupImg?.src || '';
                        if (popupSrc && !popupSrc.startsWith('data:')) {
                            return popupSrc;
                        }
                        return '';
                    };

                    const findAlbumArtSource = async () => {
                        const exactDomUrl = findDescriptionAlbumArtUrl();
                        if (exactDomUrl) return { url: exactDomUrl, isExact: true };
                        if (initialAlbumArtUrl) return { url: initialAlbumArtUrl, isExact: true };
                        if (!isYtMusic) {
                            try {
                                const mwRes = await new Promise((resolve) => {
                                    chrome.runtime.sendMessage({ type: 'GET_MAIN_WORLD_ALBUM_ART', uid }, (resp) => {
                                        if (chrome.runtime.lastError) resolve(null);
                                        else resolve(resp);
                                    });
                                });
                                if (mwRes?.url) {
                                    return { url: mwRes.url, isExact: true };
                                }
                            } catch (e) {}
                        }
                        if (isYtMusic) return { url: '', isExact: false };
                        const msArtwork = navigator.mediaSession?.metadata?.artwork;
                        if (msArtwork && msArtwork.length > 0) {
                            const artSrc = msArtwork[msArtwork.length - 1]?.src || '';
                            if (artSrc && (!uid || artSrc.includes(uid) || artSrc.includes('googleusercontent.com'))) {
                                return { url: artSrc, isExact: artSrc.includes('googleusercontent.com') };
                            }
                        }
                        return { url: uid ? `https://i.ytimg.com/vi/${uid}/hqdefault.jpg` : '', isExact: false };
                    };

                    const applyAlbumArtColors = async () => {
                        const { url: artUrl, isExact } = await findAlbumArtSource();
                        if (!artUrl) return false;
                        if (artUrl === lastAppliedArtUrl) return isExact;
                        lastAppliedArtUrl = artUrl;
                        try {
                            const { extractProminentColorsFromUrl } = await import(chrome.runtime.getURL('utils.js'));
                            const colors = await extractProminentColorsFromUrl(artUrl);
                            if (colors?.bubbleColors?.length && container?.getAttribute('data-uid') === uid) {
                                setBubblePalette(colors.bubbleColors);
                            }
                        } catch (e) {}
                        return isExact;
                    };

                    applyAlbumArtColors().then((hasExactArt) => {
                        if (hasExactArt || isYtMusic) return;
                        const wf = document.querySelector('ytd-watch-flexy:not([hidden])') || document.querySelector('ytd-watch-flexy');
                        const popupContainer = document.querySelector('ytd-popup-container');
                        if (!wf && !popupContainer) return;
                        albumArtObserver = new MutationObserver(() => {
                            applyAlbumArtColors().then((done) => {
                                if (done && albumArtObserver) {
                                    albumArtObserver.disconnect();
                                    albumArtObserver = null;
                                }
                            });
                        });
                        if (wf) {
                            albumArtObserver.observe(wf, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
                        }
                        if (popupContainer) {
                            albumArtObserver.observe(popupContainer, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
                        }
                    });

                    const themeObserver = new MutationObserver(() => {
                        applyBubbleThemes();
                    });
                    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['dark', 'style', 'class'] });

                    const videoElem = document.querySelector('video');
                    let viewW = 420, viewH = 560, baseSize = 520;

                    const blobConfigs = [
                        {
                            homeX: 0.22, homeY: 0.28,
                            orbitX: 0.34, orbitY: 0.28,
                            speedX: 0.21, speedY: 0.16,
                            rotSpeed: 11,
                            stretchFreq: 0.27,
                            phase: 0.4
                        },
                        {
                            homeX: 0.76, homeY: 0.68,
                            orbitX: 0.36, orbitY: 0.30,
                            speedX: 0.17, speedY: 0.23,
                            rotSpeed: -14,
                            stretchFreq: 0.22,
                            phase: 2.3
                        },
                        {
                            homeX: 0.35, homeY: 0.72,
                            orbitX: 0.32, orbitY: 0.34,
                            speedX: 0.25, speedY: 0.19,
                            rotSpeed: 9,
                            stretchFreq: 0.31,
                            phase: 4.1
                        }
                    ];

                    class AppleMeshLobe {
                        constructor(el, cfg) {
                            this.el = el;
                            this.cfg = cfg;
                            this.t = cfg.phase;
                            this.angle = cfg.phase * 30;
                        }

                        applySize() {
                            this.el.style.width = baseSize + 'px';
                            this.el.style.height = baseSize + 'px';
                        }

                        update(dt) {
                            this.t += dt;
                            this.angle = (this.angle + this.cfg.rotSpeed * dt) % 360;

                            const normX = this.cfg.homeX
                                + Math.sin(this.t * this.cfg.speedX) * this.cfg.orbitX
                                + Math.cos(this.t * this.cfg.speedY * 0.6) * 0.08;
                            const normY = this.cfg.homeY
                                + Math.cos(this.t * this.cfg.speedY) * this.cfg.orbitY
                                + Math.sin(this.t * this.cfg.speedX * 0.7) * 0.08;

                            const x = (normX * viewW) - (baseSize * 0.5);
                            const y = (normY * viewH) - (baseSize * 0.5);

                            const stretch = Math.sin(this.t * this.cfg.stretchFreq);
                            const scaleX = 1.25 + stretch * 0.28;
                            const scaleY = 1.25 - stretch * 0.22;

                            this.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${this.angle.toFixed(1)}deg) scale(${scaleX.toFixed(3)}, ${scaleY.toFixed(3)})`;
                        }
                    }

                    const lobes = bubbles.map((el, i) => new AppleMeshLobe(el, blobConfigs[i]));

                    function updateDimensions() {
                        const rect = wrapper.getBoundingClientRect();
                        viewW = rect.width || 420;
                        viewH = rect.height || 560;
                        baseSize = Math.round(Math.max(viewW, viewH, 420) * 1.35);
                        lobes.forEach(lobe => lobe.applySize());
                    }

                    updateDimensions();

                    const FRAME_INTERVAL = 1000 / 30;
                    let isVisible = true;
                    let rafId = null;
                    let lastTimestamp = performance.now();

                    function tick(now) {
                        if (!isVisible || document.hidden) {
                            rafId = null;
                            return;
                        }

                        rafId = requestAnimationFrame(tick);

                        const elapsed = now - lastTimestamp;
                        if (elapsed < FRAME_INTERVAL) return;

                        const rawDt = Math.min(elapsed / 1000, 0.1);
                        lastTimestamp = now - (elapsed % FRAME_INTERVAL);

                        const playbackMultiplier = (videoElem && !videoElem.paused) ? 1.0 : 0.35;
                        const dt = rawDt * playbackMultiplier;

                        for (let i = 0; i < lobes.length; i++) {
                            lobes[i].update(dt);
                        }
                    }

                    function startLoop() {
                        if (!rafId && isVisible && !document.hidden) {
                            lastTimestamp = performance.now();
                            rafId = requestAnimationFrame(tick);
                        }
                    }

                    function stopLoop() {
                        if (rafId) {
                            cancelAnimationFrame(rafId);
                            rafId = null;
                        }
                    }

                    lobes.forEach(lobe => lobe.update(0.016));

                    const resizeObserver = new ResizeObserver(() => {
                        updateDimensions();
                        lobes.forEach(lobe => lobe.update(0));
                    });
                    resizeObserver.observe(wrapper);

                    const intersectionObserver = new IntersectionObserver((entries) => {
                        isVisible = entries[0]?.isIntersecting ?? false;
                        if (isVisible) startLoop();
                        else stopLoop();
                    }, { threshold: 0.01 });
                    intersectionObserver.observe(wrapper);

                    const onVisibilityChange = () => {
                        if (document.hidden) stopLoop();
                        else startLoop();
                    };
                    document.addEventListener('visibilitychange', onVisibilityChange);

                    window.__ytfVisualizerCleanup = () => {
                        stopLoop();
                        if (themeObserver) themeObserver.disconnect();
                        if (albumArtObserver) albumArtObserver.disconnect();
                        resizeObserver.disconnect();
                        intersectionObserver.disconnect();
                        document.removeEventListener('visibilitychange', onVisibilityChange);
                    };
                }

                if (!visualizerInitialized) {
                    initVisualizer();
                }
            },
            args: [lyrics, message, uid, title, profanityCheck, synced, offset, fuzzyProfanityDictionary, source, YT_SELECTORS, YTF_SELECTORS, YTM_SELECTORS, savedFontSize, isMusic, isRateLimited, rateLimitRetryAfter, platform, mainWorldAlbumArtUrl]
        });
    };

    /**
     * Reads the album art URL directly from YouTube's MAIN-world hero-card data
     * even when the Description panel has not been opened yet.
     */
    async function getMainWorldAlbumArt(tabId, expectedUid) {
        try {
            const results = await chrome.scripting.executeScript({
                target: { tabId },
                world: 'MAIN',
                function: (uid) => {
                    const wf = document.querySelector('ytd-watch-flexy:not([hidden])');
                    if (!wf) return '';
                    const domUid = wf.getAttribute('video-id');
                    if (uid && domUid && domUid !== uid) return '';
                    const respVid = wf.__data?.watchNextResponse?.currentVideoEndpoint?.watchEndpoint?.videoId;
                    if (uid && respVid && respVid !== uid) return '';

                    const domImg = wf.querySelector(
                        'ytd-structured-description-content-renderer yt-hero-card-background-view-model img, ytd-structured-description-content-renderer .ytHeroCardBackgroundViewModelHost img'
                    );
                    const domSrc = domImg?.currentSrc || domImg?.src || '';
                    if (domSrc && !domSrc.startsWith('data:')) return domSrc;

                    const hero = wf.querySelector('ytd-structured-description-content-renderer [section-identifier="hero-card"]');
                    const sources = hero?.data?.contents?.[0]?.cardViewModel?.background?.heroCardBackgroundViewModel?.image?.sources;
                    if (Array.isArray(sources) && sources.length > 0) {
                        const src = sources[sources.length - 1]?.url || sources[0]?.url || '';
                        if (src && !src.startsWith('data:')) return src;
                    }

                    try {
                        const heroJson = hero?.data ? JSON.stringify(hero.data) : '';
                        const m = heroJson.match(/"heroCardBackgroundViewModel":\{"image":\{"sources":\[\{"url":"([^"]+)"/);
                        if (m?.[1]) return m[1];
                    } catch (e) {}

                    return '';
                },
                args: [expectedUid]
            });
            return results?.[0]?.result || '';
        } catch (e) {
            return '';
        }
    }

    /**
     * Extracts song metadata from YouTube Music player bar or mediaSession.
     */
    async function getYouTubeMusicMetadata(tabId, uid) {
        try {
            const results = await chrome.scripting.executeScript({
                target: { tabId },
                function: (expectedUid, YTM_SEL) => {
                    const moviePlayer = document.getElementById('movie_player');
                    const mpData = moviePlayer?.getVideoData ? moviePlayer.getVideoData() : null;
                    const bar = document.querySelector(YTM_SEL.PLAYER_BAR.ROOT);
                    let title = '';
                    let channel = '';

                    if (mpData && (!expectedUid || mpData.video_id === expectedUid)) {
                        title = mpData.title || '';
                        channel = mpData.author || '';
                    }

                    if (!title) {
                        title = bar?.querySelector(YTM_SEL.PLAYER_BAR.TITLE)?.getAttribute('title') ||
                                bar?.querySelector(YTM_SEL.PLAYER_BAR.TITLE)?.textContent?.trim() ||
                                navigator.mediaSession?.metadata?.title || '';
                    }
                    if (!channel) {
                        channel = bar?.querySelector(YTM_SEL.PLAYER_BAR.ARTIST_LINK)?.textContent?.trim() ||
                                  navigator.mediaSession?.metadata?.artist || '';
                    }
                    if (!channel) {
                        const byline = bar?.querySelector(YTM_SEL.PLAYER_BAR.BYLINE)?.textContent?.trim() || '';
                        channel = byline.split('•')[0]?.trim() || '';
                    }
                    return { isMusic: true, title, channel };
                },
                args: [uid, YTM_SELECTORS]
            });
            return results?.[0]?.result || { isMusic: true, title: '', channel: '' };
        } catch (e) {
            console.warn('getYouTubeMusicMetadata error:', e);
            return { isMusic: true, title: '', channel: '' };
        }
    }

	/**
	 * Checks if the current tab is playing music and extracts song metadata.
	 */
    async function getVideoMusicMetadata(tabId, uid) {
        try {
            const results = await chrome.scripting.executeScript({
                target: { tabId },
                function: (expectedUid, YT_SEL) => {
                    function normalizeToken(str) {
                        return String(str || '')
                            .toLowerCase()
                            .replace(/[\u2010-\u2015\u2212]/g, '-')
                            .replace(/[^\p{L}\p{N}\s]/gu, ' ')
                            .replace(/\s+/g, ' ')
                            .trim();
                    }

                    function cleanField(str) {
                        return String(str || '')
                            .replace(/\b(feat|ft)\b\.?/i, '')
                            .replace(/\s+/g, ' ')
                            .trim();
                    }

                    function pickMainArtistFromList(artists, fallbackChannel) {
                        const cleaned = (artists || []).map(a => cleanField(a)).filter(Boolean);
                        if (cleaned.length === 0) return '';
                        const cleanChannel = cleanField(String(fallbackChannel || '').replace(/\s*-\s*Topic$/i, '').trim());
                        const normChannel = normalizeToken(cleanChannel);
                        if (normChannel) {
                            const match = cleaned.find(a => {
                                const na = normalizeToken(a);
                                return na === normChannel || na.includes(normChannel) || normChannel.includes(na);
                            });
                            if (match) return match;
                        }
                        return cleaned[0];
                    }

                    function extractPrimaryArtist(rawArtist, fallbackChannel) {
                        let s = String(rawArtist || '').replace(/\s*(?:\(|\[)?\b(?:feat|ft|featuring)\b\.?.*$/i, '');
                        s = cleanField(s);
                        if (!s) return '';
                        const cleanChannel = cleanField(String(fallbackChannel || '').replace(/\s*-\s*Topic$/i, '').trim());
                        const normChannel = normalizeToken(cleanChannel);
                        if (normChannel && normalizeToken(s) === normChannel) {
                            return s;
                        }
                        const parts = s.split(/\s*,(?!\s*the\b)\s*|\s*[·;/]\s*/i).map(p => p.trim()).filter(Boolean);
                        if (parts.length > 1) {
                            return pickMainArtistFromList(parts, cleanChannel);
                        }
                        if (normChannel) {
                            const ampParts = s.split(/\s+(?:&|x|×)\s+/i).map(p => p.trim()).filter(Boolean);
                            if (ampParts.length > 1) {
                                const match = ampParts.find(p => normalizeToken(p) === normChannel);
                                if (match) return match;
                            }
                        }
                        return s;
                    }

                    function isMusicCardFresh(cardTitle, cardArtist, fallbackTitle, fallbackChannel) {
                        if (!cardTitle) return false;
                        if (cardArtist && /\(born\s+\d{4}\)/i.test(cardArtist)) return false;

                        const normCardTitle = normalizeToken(cardTitle);
                        const normCardArtist = normalizeToken(cardArtist);
                        const normFallbackTitle = normalizeToken(fallbackTitle);
                        const normFallbackChannel = normalizeToken(fallbackChannel);

                        if (!normCardTitle || !normFallbackTitle) return false;

                        if (normFallbackTitle.includes(normCardTitle) || normCardTitle.includes(normFallbackTitle)) {
                            return true;
                        }

                        if (normCardArtist && (normFallbackChannel.includes(normCardArtist) || normFallbackTitle.includes(normCardArtist))) {
                            return true;
                        }

                        const cardTokens = normCardTitle.split(/\s+/).filter(t => t.length > 2);
                        if (cardTokens.length > 0) {
                            const matchingTokens = cardTokens.filter(t => normFallbackTitle.includes(t));
                            if (matchingTokens.length >= Math.ceil(cardTokens.length * 0.6)) {
                                return true;
                            }
                        }

                        return false;
                    }

                    function extractMusicCard(watchFlexy, fallbackTitle, fallbackChannel) {
                        const isExcludedSection = (sec) => {
                            const header = sec.querySelector(
                                YT_SEL.METADATA.SECTION_HEADER_TITLE || '.videoAttributesSectionViewModelTitle, .yt-video-attributes-section-view-model__title, #header-container #title, h3, h2, #title'
                            )?.textContent?.trim()?.toLowerCase() || '';
                            return header.includes('people') || header.includes('cast') || header.includes('game') || header.includes('place') || header.includes('creator');
                        };

                        const isMusicSection = (sec) => {
                            const header = sec.querySelector(
                                YT_SEL.METADATA.SECTION_HEADER_TITLE || '.videoAttributesSectionViewModelTitle, .yt-video-attributes-section-view-model__title, #header-container #title, h3, h2, #title'
                            )?.textContent?.trim()?.toLowerCase() || '';
                            if (
                                header.includes('music') ||
                                header.includes('song') ||
                                header.includes('música') ||
                                header.includes('musique') ||
                                header.includes('musik')
                            ) {
                                return true;
                            }
                            const badge = sec.querySelector(YT_SEL.METADATA.MUSIC_BADGE);
                            if (badge && badge.textContent.trim().toLowerCase().includes('music')) {
                                return true;
                            }
                            return false;
                        };

                        const extractDetailsFromCard = (cardEl) => {
                            if (!cardEl) return null;

                            const parentSec = cardEl.closest('yt-video-attributes-section-view-model, ytd-horizontal-card-list-renderer');
                            if (parentSec && isExcludedSection(parentSec)) {
                                return null;
                            }

                            let titleEl = cardEl.querySelector(
                                '.ytVideoAttributeViewModelTitle, .yt-video-attribute-view-model__title'
                            );
                            let artistEl = cardEl.querySelector(
                                '.ytVideoAttributeViewModelSubtitle, .yt-video-attribute-view-model__subtitle, .yt-video-attribute-view-model__secondary-subtitle'
                            );

                            if (!titleEl) {
                                titleEl = cardEl.querySelector(
                                    '.ytVideoAttributeViewModelMetadata > :nth-child(1) > :nth-child(1), .yt-video-attribute-view-model__metadata > :nth-child(1) > :nth-child(1), .yt-video-attribute-view-model__secondary > :nth-child(1)'
                                );
                            }
                            if (!artistEl) {
                                artistEl = cardEl.querySelector(
                                    '.ytVideoAttributeViewModelMetadata > :nth-child(1) > :nth-child(2), .yt-video-attribute-view-model__metadata > :nth-child(1) > :nth-child(2), .yt-video-attribute-view-model__secondary > :nth-child(2)'
                                );
                            }

                            const title = cleanField(titleEl?.textContent);
                            const artist = extractPrimaryArtist(artistEl?.textContent, fallbackChannel);

                            if (!title) return null;

                            // Reject biographical person subtitles (e.g. "Rapper (born 1992)")
                            if (artist && /\(born\s+\d{4}\)/i.test(artist)) {
                                return null;
                            }

                            return { title, artist };
                        };

                        const sectionSelector = YT_SEL.METADATA.ATTRIBUTES_SECTION || 'yt-video-attributes-section-view-model, ytd-video-description-music-section-renderer, ytd-horizontal-card-list-renderer';
                        const sections = Array.from(watchFlexy.querySelectorAll(sectionSelector));

                        let musicSections = sections.filter(isMusicSection);

                        // If no section explicitly matched "Music", check if music badge is inside a section
                        if (musicSections.length === 0) {
                            const musicBadge = watchFlexy.querySelector(YT_SEL.METADATA.MUSIC_BADGE);
                            if (musicBadge) {
                                const badgeSec = musicBadge.closest(sectionSelector);
                                if (badgeSec && !isExcludedSection(badgeSec)) {
                                    musicSections.push(badgeSec);
                                }
                            }
                        }

                        let candidateCards = [];
                        if (musicSections.length > 0) {
                            for (const sec of musicSections) {
                                let cards = Array.from(sec.querySelectorAll('yt-video-attribute-view-model'));
                                if (cards.length === 0) {
                                    cards = Array.from(sec.querySelectorAll('.yt-video-attribute-view-model__metadata, .ytVideoAttributeViewModelContentContainer'));
                                }
                                candidateCards.push(...cards);
                            }
                        } else {
                            const allCards = Array.from(
                                watchFlexy.querySelectorAll(
                                    'yt-video-attribute-view-model, .yt-video-attribute-view-model__metadata, .ytVideoAttributeViewModelContentContainer'
                                )
                            );
                            candidateCards = allCards.filter(c => {
                                const sec = c.closest('yt-video-attributes-section-view-model, ytd-horizontal-card-list-renderer');
                                return !sec || !isExcludedSection(sec);
                            });
                        }

                        let firstValidCandidate = null;
                        for (const card of candidateCards) {
                            const details = extractDetailsFromCard(card);
                            if (!details) continue;

                            if (isMusicCardFresh(details.title, details.artist, fallbackTitle, fallbackChannel)) {
                                return { title: details.title, artist: details.artist, isCardValid: true, isMusicSection: musicSections.length > 0 };
                            }

                            if (!firstValidCandidate && musicSections.length > 0) {
                                firstValidCandidate = details;
                            }
                        }

                        if (firstValidCandidate) {
                            return { title: firstValidCandidate.title, artist: firstValidCandidate.artist, isCardValid: true, isMusicSection: true };
                        }

                        // Fallback for YouTube's newer structured description list items (Song / Artist rows)
                        const structuredDescSelector = YT_SEL.METADATA.STRUCTURED_DESCRIPTION || 'ytd-structured-description-content-renderer';
                        const listItemSelector = YT_SEL.METADATA.LIST_ITEM || 'yt-list-item-view-model';
                        const listTitleSelector = YT_SEL.METADATA.LIST_ITEM_TITLE || '.ytListItemViewModelTitle, .yt-list-item-view-model__title';
                        const listValueSelector = YT_SEL.METADATA.LIST_ITEM_VALUE || '.ytListItemViewModelTrailingLabel, .ytListItemViewModelTrailing, .yt-list-item-view-model__trailing-text';
                        const listLinksSelector = YT_SEL.METADATA.LIST_ITEM_LINKS || 'a[href*="/channel/"], a[href*="/@"], a';

                        const listItems = Array.from(watchFlexy.querySelectorAll(`${structuredDescSelector} ${listItemSelector}`));
                        const songPairs = [];
                        let currentPair = null;

                        for (const item of listItems) {
                            const label = item.querySelector(listTitleSelector)?.textContent?.trim()?.toLowerCase() || '';
                            const value = cleanField(item.querySelector(listValueSelector)?.textContent);
                            if (!label || !value) continue;

                            if (label === 'song' || label === 'track') {
                                if (currentPair && currentPair.title) {
                                    songPairs.push(currentPair);
                                }
                                currentPair = { title: value, artist: '' };
                            } else if ((label === 'artist' || label === 'artists') && currentPair && !currentPair.artist) {
                                const artistLinks = Array.from(item.querySelectorAll(listLinksSelector))
                                    .map(a => cleanField(a.textContent))
                                    .filter(Boolean);
                                currentPair.artist = artistLinks.length > 1
                                    ? pickMainArtistFromList(artistLinks, fallbackChannel)
                                    : extractPrimaryArtist(artistLinks[0] || value, fallbackChannel);
                            }
                        }
                        if (currentPair && currentPair.title) {
                            songPairs.push(currentPair);
                        }

                        for (const pair of songPairs) {
                            if (isMusicCardFresh(pair.title, pair.artist, fallbackTitle, fallbackChannel)) {
                                return { title: pair.title, artist: pair.artist, isCardValid: true, isMusicSection: true };
                            }
                        }
                        if (songPairs.length > 0) {
                            return { title: songPairs[0].title, artist: songPairs[0].artist, isCardValid: true, isMusicSection: true };
                        }

                        // Fallback for YouTube's "Music -> 1 song" popup card when expanded in Description
                        const popupItems = Array.from(document.querySelectorAll('ytd-popup-container .ytListItemViewModelInPopup'));
                        for (const popupItem of popupItems) {
                            const popupTitle = cleanField(popupItem.querySelector(listTitleSelector)?.textContent);
                            const popupArtist = extractPrimaryArtist(
                                popupItem.querySelector('.ytListItemViewModelSubtitle, .yt-list-item-view-model__subtitle')?.textContent,
                                fallbackChannel
                            );
                            if (popupTitle && isMusicCardFresh(popupTitle, popupArtist, fallbackTitle, fallbackChannel)) {
                                return { title: popupTitle, artist: popupArtist, isCardValid: true, isMusicSection: true };
                            }
                        }

                        return null;
                    }

                    function parseFallbackMetadata(fallbackTitle, fallbackChannel) {
                        let rawTitle = String(fallbackTitle || '').trim();
                        let rawChannel = String(fallbackChannel || '').trim();

                        let cleanedTitle = rawTitle
                            .replace(/\[[^\]]*\]/g, '')
                            .replace(/\((?:official\s*(?:video|audio|music\s*video|lyric\s*video)?|lyrics?|visualizer|remastered|audio|hd|4k)\)/gi, '')
                            .replace(/\b(official\s*(?:music\s*)?video|official\s*audio|lyric\s*video)\b/gi, '')
                            .replace(/\s+/g, ' ')
                            .trim();

                        let title = '';
                        let channel = '';

                        const dashMatch = cleanedTitle.match(/^(.+?)\s*[-–—]\s*(.+)$/);
                        if (dashMatch) {
                            const part1 = dashMatch[1].trim();
                            const part2 = dashMatch[2].trim();
                            const normChannel = normalizeToken(rawChannel);

                            if (normChannel && normalizeToken(part1).includes(normChannel)) {
                                channel = part1;
                                title = part2;
                            } else if (normChannel && normalizeToken(part2).includes(normChannel)) {
                                channel = part2;
                                title = part1;
                            } else {
                                channel = part1;
                                title = part2;
                            }
                        } else {
                            title = cleanedTitle;
                            channel = rawChannel.replace(/\s*-\s*Topic$/i, '').trim();
                        }

                        title = title.replace(/\s*(?:\(|\[)?\b(?:feat|ft|featuring)\b\.?.*$/i, '').trim();
                        channel = extractPrimaryArtist(channel, fallbackChannel);

                        return {
                            title: cleanField(title),
                            channel: cleanField(channel)
                        };
                    }

                    const watchFlexy = document.querySelector('ytd-watch-flexy:not([hidden])');
                    if (!watchFlexy) return JSON.stringify({ isMusic: false, val: '', channel: '' });
                    const domUid = watchFlexy.getAttribute('video-id');
                    if (expectedUid && domUid && domUid !== expectedUid) {
                        return JSON.stringify({ isMusic: false, val: '', channel: '' });
                    }

                    const musicBadge = watchFlexy.querySelector(YT_SEL.METADATA.MUSIC_BADGE);
                    const hasMusicBadge = musicBadge != null && musicBadge.textContent.trim() === 'Music';

                    const fallbackTitleEl = watchFlexy.querySelector(YT_SEL.METADATA.FALLBACK_TITLE);
                    const fallbackTitle = fallbackTitleEl?.textContent?.trim() || '';

                    const fallbackChannelEl = watchFlexy.querySelector(YT_SEL.METADATA.FALLBACK_CHANNEL);
                    const fallbackChannel = fallbackChannelEl?.textContent?.trim() || '';

                    let val = '';
                    let channel = '';
                    let isCardValid = false;

                    const cardResult = extractMusicCard(watchFlexy, fallbackTitle, fallbackChannel);

                    if (cardResult) {
                        val = cardResult.title;
                        channel = cardResult.artist;
                        isCardValid = cardResult.isCardValid;
                    }

                    const hasStructuredMusicRow = Array.from(
                        watchFlexy.querySelectorAll(
                            `${YT_SEL.METADATA.STRUCTURED_DESCRIPTION || 'ytd-structured-description-content-renderer'} ${YT_SEL.METADATA.LIST_ITEM || 'yt-list-item-view-model'} ${YT_SEL.METADATA.LIST_ITEM_TITLE || '.ytListItemViewModelTitle, .yt-list-item-view-model__title'}`
                        )
                    ).some(el => {
                        const t = el.textContent?.trim()?.toLowerCase();
                        return t === 'music' || t === 'song';
                    });

                    const isMusic = hasMusicBadge || Boolean(cardResult?.isMusicSection) || hasStructuredMusicRow;

                    if (!isCardValid && fallbackTitle) {
                        const fallbackParsed = parseFallbackMetadata(fallbackTitle, fallbackChannel);
                        if (fallbackParsed.title) {
                            val = fallbackParsed.title;
                            channel = fallbackParsed.channel;
                        }
                    }

                    return JSON.stringify({ isMusic, val, channel });
                },
                args: [uid, YT_SELECTORS]
            });

            return results && results[0]?.result ? JSON.parse(results[0].result) : { isMusic: false, val: '', channel: '' };
        } catch (e) {
            console.warn('getVideoMusicMetadata error:', e);
            return { isMusic: false, val: '', channel: '' };
        }
    }

    async function musicCheck(tabId, uid) {
        const metadata = await getVideoMusicMetadata(tabId, uid);
        return metadata.isMusic;
    }

    async function findSongAndArtist(tabId, uid) {
        const metadata = await getVideoMusicMetadata(tabId, uid);
        return [{ result: JSON.stringify({ val: metadata.val, channel: metadata.channel }) }];
    }

    async function killShort(tabId, val) {
        await chrome.scripting.executeScript({
			target: { tabId },
			function: (val, YT_SEL) => {
				document.documentElement.classList.toggle(YT_SEL.SHORTS.HIDE_CLASS, Boolean(val));
            },
            args: [val, YT_SELECTORS]
		});
    }

    async function toggleProfanityFilter(tabId, bool) {
        console.log('TAB ID :: ', tabId)
        var uid = await chrome.scripting.executeScript({
            target: { tabId },
            function: (YTF_SEL) => {
                var container = document.querySelector(YTF_SEL.CONTAINER.ROOT)
                return container?.getAttribute('data-uid')
            },
            args: [YTF_SELECTORS]
        });

        if (uid[0]?.result) {
            const targetUid = uid[0].result;
            const lyricsObj = await getFromStorage(targetUid);
            await saveObject('yt-userPrefs', { profanity: (!bool).toString() });

            if (isEmpty(lyricsObj)) {
                return;
            }

            const lyrics = lyricsObj[targetUid]?.lyrics;
            const synced = lyricsObj[targetUid]?.synced;

            await chrome.scripting.executeScript({
                target: { tabId },
                function: (bool, lyrics, synced, fuzzyProfanityDictionary, YTF_SEL) => {
                    const container = document.querySelector(YTF_SEL.CONTAINER.INTERMEDIATE);
                    const lyricContainer = container?.querySelector(YTF_SEL.CONTAINER.LYRIC_CONTAINER);
                    if (!lyricContainer) return;

                    const parsed = parseFloat(localStorage.getItem('fontSize') || '24px');
                    lyricContainer.style.fontSize = (!isNaN(parsed) ? Math.min(Math.max(parsed, 14), 36) : 24) + 'px';

                    const lyricLines = lyricContainer.querySelectorAll('.lyric-line');

                    if (bool) {
                        lyricContainer.setAttribute('data-profanity', 'true');
                        for (let i = 0; i < lyricLines.length; i++) {
                            if (lyricLines[i].classList.contains("am-interlude-line")) continue;
                            lyricLines[i].textContent = synced ? lyrics[i][1] : lyrics[i];
                        }
                    } else {
                        lyricContainer.setAttribute('data-profanity', 'false');

                        const pattern = fuzzyProfanityDictionary.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
                        const re = new RegExp(`(${pattern})`, 'giu');

                        lyricLines.forEach(l => {
                            if (l.classList.contains("am-interlude-line")) return;
                            l.textContent = l.textContent.replaceAll(re, match => {
                                if (match.length <= 1) return '*';
                                return match.charAt(0) + '*'.repeat(match.length - 1);
                            });
                        });
                    }
                },
                args: [bool, lyrics, synced, fuzzyProfanityDictionary, YTF_SELECTORS]
            });
        }
    }
    function injectClickValidator(tabId) {
        if (!tabId) return;

        chrome.scripting.executeScript({
            target: { tabId },
            world: 'MAIN',
            // Inject as early as possible (e.g. document_start via content script or declarative rules)
            func: () => {
                'use strict';
                if (window.__trustedClickOverrideInjected) return;
                window.__trustedClickOverrideInjected = true;

                const originalAddEventListener = EventTarget.prototype.addEventListener;

                EventTarget.prototype.addEventListener = function (type, listener, options) {
                    if (type !== 'click' && type !== 'pointerdown' && type !== 'mousedown') {
                        return originalAddEventListener.call(this, type, listener, options);
                    }

                    // Support both function callbacks and EventListener objects ({ handleEvent })
                    const isFunction = typeof listener === 'function';
                    const callback = isFunction ? listener : (listener && listener.handleEvent);
                    if (!callback) return originalAddEventListener.call(this, type, listener, options);

                    const wrappedCallback = function (event) {
                        // Check if event was targeted at a skip button or its children (even in Shadow DOM)
                        const path = event.composedPath ? event.composedPath() : [event.target];
                        const isTargetButton = path.some(el =>
                            el && el.classList && (
                                el.classList.contains('ytp-ad-skip-button-modern') ||
                                el.classList.contains('ytp-ad-skip-button') ||
                                el.classList.contains('ytp-skip-ad-button') ||
                                (el.matches && el.matches('[class*="skip-button"], button[class*="skip"]'))
                            )
                        );

                        if (isTargetButton && !event.isTrusted) {
                            // Proxy the real event object directly (preserves C++ internal slots & methods)
                            const proxiedEvent = new Proxy(event, {
                                get(target, prop, receiver) {
                                    if (prop === 'isTrusted') {
                                        return true; // Bypass isTrusted check!
                                    }
                                    const val = Reflect.get(target, prop, receiver);
                                    return typeof val === 'function' ? val.bind(target) : val;
                                }
                            });
                            return callback.call(this, proxiedEvent);
                        }

                        return callback.call(this, event);
                    };

                    const wrappedListener = isFunction ? wrappedCallback : { handleEvent: wrappedCallback };
                    return originalAddEventListener.call(this, type, wrappedListener, options);
                };
            }
        });
    }

    function injectAdDetector() {
        chrome.scripting.executeScript({
            target: { tabId },
            world: 'MAIN',
            args: [YT_SELECTORS],
            func: (YT_SEL) => {
                const video = document.querySelector(YT_SEL.PLAYER.VIDEO);
                var movie_player = document.querySelector(YT_SEL.PLAYER.MOVIE_PLAYER);
                if (!movie_player) {
                    return
                }
                observer = new MutationObserver(() => {
                    var adOverlay = movie_player.querySelector(YT_SEL.ADS.AD_OVERLAY);
                    if (!adOverlay) {
                        video.muted = false;
                        return;
                    }
                    console.log('Ad overlay detected & muted');
                    video.muted = true;
                    if (video.paused) {
                        video.play?.();
                    }
                    if (video && Number.isFinite(video.duration) && video.duration > 0.5 && video.currentTime < video.duration - 0.5) {
                        video.currentTime = video.duration - 0.5;
                    }
                    const skipButton = document.querySelector(YT_SEL.ADS.SKIP_BUTTON);
                    if (skipButton) {
                        skipButton.click();
                        console.log('Skip ad button clicked');
                    }
                });

                console.log(':::Observer injected:::')
                observer.observe(movie_player, {
                    childList: true,
                    subtree: true,
                    attributes: true,
                    attributeFilter: ['class']
                });

            }
        });
    }

})();
