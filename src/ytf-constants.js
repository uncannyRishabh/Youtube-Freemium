/**
 * ytf-constants.js
 * Centralized DOM Query Selectors and UI Constants for YouTube Freemium Extension
 */

/**
 * YouTube Native DOM Selectors
 * Targets YouTube's own player, layout, metadata containers, and shelf elements.
 */
export const YT_SELECTORS = {
    LAYOUT: {
        PRIMARY: 'ytd-watch-flexy #primary > #primary-inner',
        SECONDARY: 'ytd-watch-flexy #secondary',
        SECONDARY_INNER: 'ytd-watch-flexy #secondary > #secondary-inner',
        WATCH_FLEXY: 'ytd-watch-flexy',
        /**
         * Resolves the target injection container based on viewport width
         * @param {boolean} isNarrow - True if window.innerWidth < 1000
         */
        TARGET: (isNarrow) => isNarrow
            ? 'ytd-watch-flexy #primary > #primary-inner'
            : 'ytd-watch-flexy #secondary'
    },
    PLAYER: {
        VIDEO: 'video',
        PRIMARY_VIDEO: '#primary video',
        MOVIE_PLAYER: '#movie_player'
    },
    METADATA: {
        MUSIC_BADGE: 'button-view-model a',
        MUSIC_HEADER_TITLE: '#header-container #title',
        ATTRIBUTES_SECTION: 'yt-video-attributes-section-view-model, ytd-video-description-music-section-renderer, ytd-horizontal-card-list-renderer',
        SECTION_HEADER_TITLE: '.videoAttributesSectionViewModelTitle, .yt-video-attributes-section-view-model__title, #header-container #title, h3, h2, #title',
        MUSIC_CARD_ELEMENTS: [
            'yt-video-attribute-view-model',
            '.yt-video-attribute-view-model__metadata',
            '.ytVideoAttributeViewModelContentContainer'
        ],
        MUSIC_CARD_CONTAINERS: [
            '.yt-video-attribute-view-model__metadata',
            '.ytVideoAttributeViewModelContentContainer'
        ],
        MUSIC_CARD_TITLE_SUFFIX: ' > .ytVideoAttributeViewModelMetadata > :nth-child(1) > :nth-child(1)',
        MUSIC_CARD_ARTIST_SUFFIX: ' > .ytVideoAttributeViewModelMetadata > :nth-child(1) > :nth-child(2)',
        STRUCTURED_DESCRIPTION: 'ytd-structured-description-content-renderer',
        LIST_ITEM: 'yt-list-item-view-model',
        LIST_ITEM_TITLE: '.ytListItemViewModelTitle, .yt-list-item-view-model__title',
        LIST_ITEM_VALUE: '.ytListItemViewModelTrailingLabel, .ytListItemViewModelTrailing, .yt-list-item-view-model__trailing-text',
        LIST_ITEM_LINKS: 'a[href*="/channel/"], a[href*="/@"], a',
        FALLBACK_TITLE: '#above-the-fold h1, ytd-watch-metadata #title, #above-the-fold #title',
        FALLBACK_CHANNEL: '#upload-info > #channel-name > div > div'
    },
    SHORTS: {
        RICH_SHELF: 'ytd-rich-shelf-renderer',
        REEL_SHELF: 'ytd-reel-shelf-renderer',
        RICH_SECTION_SHELF: 'ytd-rich-section-renderer ytd-rich-shelf-renderer',
        ALL_SHELVES: 'ytd-rich-shelf-renderer, ytd-reel-shelf-renderer',
        HIDE_CLASS: 'hide-youtube-shelves'
    },
    ADS: {
        AD_OVERLAY: '.ytp-ad-player-overlay-layout',
        SKIP_BUTTON: '.ytp-skip-ad-button',
        ALL_SKIP_CLASSES: [
            'videoAdUiSkipButton',
            'ytp-ad-skip-button ytp-button',
            'ytp-ad-skip-button-modern ytp-button',
            'ytp-skip-ad-button'
        ]
    }
};

/**
 * YouTube Freemium Injected DOM Selectors
 * Targets elements created and managed by the extension inside the YouTube page.
 */
export const YTF_SELECTORS = {
    CONTAINER: {
        ROOT: '#yf-container',
        CLASS: '.yf-container',
        IN_PRIMARY: 'ytd-watch-flexy #primary > #primary-inner > #yf-container',
        IN_SECONDARY: 'ytd-watch-flexy #secondary > #yf-container',
        IN_SECONDARY_INNER: 'ytd-watch-flexy #secondary > #secondary-inner > #yf-container',
        INTERMEDIATE: '#intermediateContainer',
        SEARCHING: '#searchingDiv',
        NOT_FOUND: '#notFound',
        LYRIC_CONTAINER: '#lyricContainer',
        SWAP_TARGETS: '#searchingDiv, #intermediateContainer, #lyricContainer, #notFound',
        COLLAPSED_CLASS: 'collapsed'
    },
    HEADER: {
        ROOT: '#header',
        TOP_ROW: '.yf-header-top',
        BOTTOM_ROW: '.yf-header-bottom',
        ACTIONS: '.yf-header-actions',
        NOW_PLAYING_LABEL: '.now-playing',
        NOW_PLAYING_INPUT: '.now-playing-text-input',
        NOW_PLAYING_INPUT_ID: '#now-playing-text-input',
        SEARCH_BTN: '.yf-search-btn',
        PROGRESS_BAR: '#ytf-progressbar',
        MENU_BTN: '.yf-menu',
        COLLAPSE_BTN: '#yf-collapse-btn',
        COLLAPSE_BTN_CLASS: '.yf-collapse-btn',
        COLLAPSE_ICON: '.yf-collapse-icon'
    },
    SEARCH: {
        DROPDOWN: '#yf-search-dropdown',
        DROPDOWN_CLASS: '.yf-search-dropdown',
        SEARCH_BTN: '.yf-search-btn',
        CLOSE_BTN: '.yf-search-close-btn',
        RESULT_ITEM: '.yf-search-result-item',
        WORD_SYNC_BADGE: '.yf-wordsync-badge',
        SYNCED_BADGE: '.yf-synced-badge',
        PLAIN_BADGE: '.yf-plain-badge'
    },
    LYRICS: {
        WORD: '.yf-word',
        WORD_CURRENT: '.yf-word-current',
        WORD_SUNG: '.yf-word-sung',
        WORD_UPCOMING: '.yf-word-upcoming'
    },
    DROPDOWN: {
        ROOT: '#yf-dropdown',
        FONT_SIZE: '#yf-font-size',
        OFFSET_TEXT: '#yf-offset-text',
        OFFSET_DECREMENT: '#ytf-offset-decrement',
        OFFSET_INCREMENT: '#ytf-offset-increment',
        REPORT_LINK: '#report'
    },
    VISUALIZER: {
        BUBBLES_WRAPPER: '.bubbles-wrapper',
        BUBBLE_1: 'bubble-1',
        BUBBLE_2: 'bubble-2',
        BUBBLE_3: 'bubble-3',
        BUBBLE_IDS: ['bubble-1', 'bubble-2', 'bubble-3']
    },
    CREDIT: {
        SOURCE_CREDIT: '.yf-source-credit',
        SOURCE_LINK: '.yf-source-link'
    },
    INTERLUDE: {
        LINE: 'am-interlude-line',
        DOTS: '.am-interlude-dots',
        DOT: '.am-interlude-dot',
        LIT: 'lit',
        PULSING: 'pulsing',
        ACTIVE: 'active'
    }
};

/**
 * External Lyrics Providers Scraper Selectors
 * Selectors for parsing DOM responses from external lyrics search results.
 */
export const SCRAPER_SELECTORS = {
    BING: {
        LYRIC_BODY: '.lyric_body',
        LYRIC_BODY_ALT: '#lyric_body',
        VERSES: '.lyric_body .verse',
        VERSES_ALT: '#lyric_body .verse',
        TOP_TITLE: '.b_topTitle',
        TAC_FACTS: '.l_tac_facts'
    },
    A2Z: {
        RINGTONE: '.ringtone'
    }
};

/**
 * Extension Popup UI Selectors
 * Selectors for interactive controls inside popup.html.
 */
export const POPUP_SELECTORS = {
    EXPLICIT_FILTER: '#explicitFilter',
    EXPLICIT_FILTER_TEXT: '#explicitFilter > .yf-menuText',
    KILL_SHORTS: '#killShorts',
    KILL_SHORTS_TEXT: '#killShorts > .yf-menuText',
    CLEAR_DATA: '#clearData',
    SKIP_ADS_MENU: '#skipAds',
    SKIP_ADS_SUBTEXT: '#skipAds .yf-menuSubText',
    SKIP_ADS_SWITCHES: '#skipAds .yf-switch',
    CAROUSEL_BOX: '#carouselBox',
    PROGRESS_LINE: '#progressLine'
};

/**
 * YouTube Music Native DOM Selectors
 * Targets YouTube Music's player bar, side panel tabs, and lyrics shelf.
 */
export const YTM_SELECTORS = {
    LAYOUT: {
        PLAYER_PAGE: 'ytmusic-player-page#player-page',
        MAIN_PANEL: '#main-panel',
        SIDE_PANEL: '#side-panel',
        TAB_RENDERER: 'ytmusic-player-page #tab-renderer',
        TABS: 'ytmusic-player-page tp-yt-paper-tab.tab-header',
        TABS_CONTAINER: 'ytmusic-player-page tp-yt-paper-tabs.tab-header-container',
        SECTION_LIST: 'ytmusic-tab-renderer#tab-renderer ytmusic-section-list-renderer',
        DESCRIPTION_SHELF: 'ytmusic-description-shelf-renderer',
        CONTENTS: 'ytmusic-tab-renderer#tab-renderer ytmusic-section-list-renderer #contents'
    },
    PLAYER_BAR: {
        ROOT: 'ytmusic-player-bar',
        TITLE: 'ytmusic-player-bar .title',
        BYLINE: 'ytmusic-player-bar .byline',
        ARTIST_LINK: 'ytmusic-player-bar .byline a[href*="/channel/"]',
        NEXT_BTN: 'ytmusic-player-bar .next-button',
        PREV_BTN: 'ytmusic-player-bar .previous-button',
        PLAY_PAUSE_BTN: 'ytmusic-player-bar #play-pause-button'
    },
    NAV_BAR: {
        HOME_BTN: 'ytmusic-nav-bar a[href="/"]',
        SEARCH_BOX: 'ytmusic-search-box input'
    },
    PLAYER: {
        VIDEO: 'video',
        MOVIE_PLAYER: '#movie_player'
    }
};

/**
 * Preserved legacy helper
 */
export const menu = () => {
    var replaceableContainer = document.createElement('div');
    replaceableContainer.id = 'replaceableContainer';
    replaceableContainer.className = 'replaceable-container';
    return replaceableContainer;
};