import { SCRAPER_SELECTORS } from './ytf-constants.js';

export function getDefaultUserPrefs(){
	return {
		profanity:'true',
		kill_shorts:false,
		skipAdsState:'OFF',
		fontSize: '24px'
	}
}

export const carouselData = [
    {
        header: "Available in YouTube Music",
        subtext: "Real-time synced lyrics directly integrated into music.youtube.com.",
        link: "https://music.youtube.com"
    },
    {
        header: "Word Sync",
        subtext: "Rolling out slowly: you have to perform search then select (doesn't come by default).",
        link: "https://github.com/uncannyRishabh/Youtube-Freemium"
    }
];

export const fuzzyProfanityDictionary = ['ass', 'bitch', 'bullshit', 'cunt', 'cock', 'dick', 'faggot', 'fuck', 'nigga', 'nigger', 'motherfuck', 'pussy', 'slut', 'shit', 'whore']
export const exactProfanityDictionary = []

/**
 * Saves an object to Chrome's local storage
 * @param {string} uid - Unique identifier for storage. If empty, saves object directly
 * @param {object} obj - Object to store
 * @returns {Promise} Promise that resolves when save is complete
 */
export async function saveObject(uid, obj) {
	// Retrieve existing data for uid so properties are merged safely across updates
	const current = await getFromStorage(uid);
	const existing = (current && current[uid]) || {};
	const merged = { ...existing, ...obj };

	// Save back to storage
	return new Promise((resolve, reject) => {
		chrome.storage.local.set({ [uid]: merged }, () => {
			if (chrome.runtime.lastError) {
				reject(chrome.runtime.lastError);
			}
			resolve();
		});
	});
}

/**
 * Retrieves data from Chrome's local storage
 * @param {string} uid - Unique identifier to retrieve
 * @returns {Promise<object>} Promise that resolves with retrieved data
 */
export function getFromStorage(uid) {
	return new Promise((resolve) => {
		chrome.storage.local.get(uid, (result) => {
			if (chrome.runtime.lastError) {
				console.error('Error getting from storage:', chrome.runtime.lastError);
				resolve({});
				return;
			}

			// Update last accessed time for video entries
			if (!isEmpty(result) && result[uid]?.title) {
				result[uid].lastAccessed = Date.now();
				chrome.storage.local.set({ [uid]: result[uid] });
			}

			resolve(result || {});
		});
	});
}

/**
 * Checks if an object is empty or null
 * @param {object} obj - Object to check
 * @returns {boolean} True if object is empty or null
 */
export function isEmpty(obj) {
	return obj == null || Object.keys(obj).length === 0;
}

/**
 * Extracts video ID from a YouTube URL
 * @param {string} url - YouTube video URL
 * @returns {string} Video ID or empty string if not found
 */
export function getVideoID(url) {
	try {
		const urlObject = new URL(url);
		const searchParams = new URLSearchParams(urlObject.search);
		return searchParams.get('v');
	} catch (e) {
		return '';
	}
}

/**
 * Builds a clean search query string
 * @param {string} query - Raw query string
 * @returns {string} Cleaned query string
 */
export function queryBuilder(q, n) {
	try {
		q = q.trim();
		q = q.replace(/\[[^\]]*\]/g, ''); // remove contents within []
		q = q.replace(/\([^)]*\)/g, ''); // remove contents within 
		q = q.replace(/\s+/g, ' '); // replace multiple spaces with a single space
		q = q.replace(/[\t\n]/g, ' '); // replace tabs and newlines with spaces

		if (!q.includes(n))
			q += ' ' + n

		return q + " lyrics"
	}
	catch (e) {
		console.log(e)
		return "(404) lyrics"
	}
}

/**
 * Generates sanitized URL for A-Z Lyrics based on song name and channel
 * @param {string} name 
 * @param {string} channel 
 * @returns 
 */
export function generateA2ZLyricsUrl(name, channel, keepParens = false) {
	name = String(name || '');
	channel = String(channel || '');

	if (channel && name.toLowerCase().includes(channel.toLowerCase())) {
		name = name.replace(new RegExp(channel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), '');
	}

	let sanitizedArtist = channel
		.replace(/\s*-\s*Topic$/i, '')
		.replace(/\[.*?\]/g, '')
		.replace(/\(.*?\)/g, '');
	if (sanitizedArtist.includes(',')) {
		sanitizedArtist = sanitizedArtist.split(',')[0];
	}
	sanitizedArtist = sanitizedArtist
		.replaceAll('$', 's')
		.replaceAll(/[^a-zA-Z0-9]/g, '')
		.toLowerCase();

	let sanitizedName = name
		.replaceAll(/\[.*?\]/g, '')
		.replace(/\b(feat|ft|featuring)\b\.?.*$/i, '');
	if (!keepParens) {
		sanitizedName = sanitizedName.replaceAll(/\(.*?\)/g, '');
	}
	sanitizedName = sanitizedName
		.replaceAll(/[^a-zA-Z0-9]/g, '')
		.toLowerCase();

	return `https://www.azlyrics.com/lyrics/${findA2ZspecificName(sanitizedArtist)}/${sanitizedName}.html`;
}

function findA2ZspecificName(name) {
	const a2zNames = {
		'theweeknd': 'weeknd',
		'thewanted': 'wanted',
		'thechainsmokers': 'chainsmokers',
		
	};

	return a2zNames[name] || name;
}

function findLRCLibspecificName(name) {
	const lrcLibNames = {
		'TYDOLLA$IGN': 'Ty Dolla $ign'	
	};

	return lrcLibNames[name] || name;
}

export async function searchLrclibdotnet(track, artist, signal) {
	const extensionStoreUrl = "https://chromewebstore.google.com/detail/youtube-freemium/pgafgbgnfoiookabcmhjeajkfmmbipnm";
	const myHeaders = new Headers();
	myHeaders.append("X-User-Agent", `Youtube Freemium (${extensionStoreUrl})`);
	myHeaders.append("Lrclib-Client", `Youtube Freemium (${extensionStoreUrl})`);
	
	const requestOptions = {
		method: "GET",
		redirect: "follow",
		headers: myHeaders,
		signal
	};

	var url = generateLRCLIBUrl(track, artist)
	console.log('searching LRCLIB : ', url)
	return await fetch(url, requestOptions)
}

function generateLRCLIBUrl(track, artist){
	// remove commas
	track = track.replaceAll(',', '').trim();

	// remove contents within []
	track = track.replace(/\[[^\]]*\]/g, '');

	// remove all special characters between brackets ()
	track = track.replaceAll(/\(.*?\)/g, '').trim();

	track = track.replaceAll('feat','')
	track = track.replaceAll('featuring','')
	
	// Keep only the primary artist if multiple comma/bullet-separated artists are passed
	artist = artist.split(/\s*,(?!\s*the\b)\s*|\s*·\s*/i)[0].replaceAll(',', '').trim();
	// remove all special characters between brackets
	artist = artist.replaceAll(/\(.*?\)/g, '').trim();
	
	track = track.replaceAll(' ','+');
	artist = artist.replaceAll(' ','+');

	track = encodeURI(track)
	artist = encodeURI(findLRCLibspecificName(artist))
	
	return `https://lrclib.net/api/get?artist_name=${artist}&track_name=${track}`;
}

let lrclibRateLimitUntil = 0;

/**
 * Helper to convert Retry-After value (in seconds or minutes) to minutes (minimum 1 min).
 */
function parseRetryAfterMinutes(rawRetryAfter) {
	const num = rawRetryAfter ? parseInt(rawRetryAfter, 10) : NaN;
	if (isNaN(num) || num <= 0) return 1;
	// If value is >= 60, treat as seconds and convert to minutes; otherwise treat as minutes/ceil
	return num >= 60 ? Math.max(1, Math.ceil(num / 60)) : num;
}

/**
 * Returns current LRCLIB rate limit / 503 cooldown status and remaining minutes.
 * @returns {{ rateLimited: boolean, retryAfter: number }}
 */
export function getLrclibRateLimitInfo() {
	const now = Date.now();
	if (lrclibRateLimitUntil > now) {
		return {
			rateLimited: true,
			retryAfter: Math.max(1, Math.ceil((lrclibRateLimitUntil - now) / 60000))
		};
	}
	return { rateLimited: false, retryAfter: 0 };
}

/**
 * Marks LRCLIB as unavailable / rate-limited for a given cooldown.
 * @param {number|string} [retryAfterVal=1]
 */
export function setLrclibRateLimited(retryAfterVal) {
	const mins = parseRetryAfterMinutes(retryAfterVal);
	lrclibRateLimitUntil = Date.now() + (mins * 60 * 1000);
	return mins;
}

/**
 * Checks whether an HTTP response or parsed JSON payload indicates LRCLIB 503 / 429 cooldown.
 */
function extractLrclibCooldown(response, jsonBody) {
	const status = response?.status;
	const bodyCode = jsonBody?.statusCode;
	if (status === 503 || status === 429 || bodyCode === 503 || bodyCode === 429) {
		const headerVal = response?.headers?.get('Retry-After') || response?.headers?.get('retry-after') || jsonBody?.retryAfter || jsonBody?.['retry-after'];
		const retryMin = setLrclibRateLimited(headerVal);
		return {
			rateLimited: true,
			statusCode: 503,
			retryAfter: retryMin
		};
	}
	return null;
}

/**
 * Splits a user query into { cleanQuery, trackName, artistName, hasDashSeparator }.
 * Only splits into trackName & artistName when '-' is explicitly given; if '-' is not
 * present or some other separator is used, hasDashSeparator is false and it searches as a single string.
 */
function parseSongArtistQuery(rawQuery) {
	const normalized = String(rawQuery || '')
		.replace(/\[[^\]]*\]/g, '')
		.replace(/[\u2010-\u2015\u2212]/g, '-')
		.trim();

	if (!normalized) {
		return { cleanQuery: '', trackName: '', artistName: '', hasDashSeparator: false };
	}

	let trackName = '';
	let artistName = '';
	let hasDashSeparator = false;

	const spacedDashIndex = normalized.indexOf(' - ');
	if (spacedDashIndex !== -1) {
		trackName = normalized.substring(0, spacedDashIndex).trim();
		artistName = normalized.substring(spacedDashIndex + 3).trim();
		hasDashSeparator = Boolean(trackName && artistName);
	} else if (normalized.includes('-')) {
		const firstDashIndex = normalized.indexOf('-');
		trackName = normalized.substring(0, firstDashIndex).trim();
		artistName = normalized.substring(firstDashIndex + 1).trim();
		hasDashSeparator = Boolean(trackName && artistName);
	}

	if (hasDashSeparator) {
		artistName = artistName.replace(/\s*-\s*Topic$/i, '').replace(/\(.*?\)/g, '').trim();
		trackName = trackName.replace(/\(.*?\)/g, '').replace(/\b(feat|ft|featuring)\b\.?.*$/i, '').trim() || trackName;
	}

	return {
		cleanQuery: normalized,
		trackName,
		artistName,
		hasDashSeparator
	};
}

/**
 * Searches LRCLIB for lyrics records with a single request:
 * - If '-' separator is given: searches separated track_name & artist_name.
 * - If '-' is not given (or another separator is present): searches as a single query string.
 * @param {string} query - Track/artist search string
 * @param {AbortSignal} [signal] - Optional abort signal
 * @returns {Promise<Array|{rateLimited: boolean, statusCode: number, retryAfter: number, results: Array}>} Matching lyrics records
 */
export async function searchLrclibRecords(query, signal) {
	const rateLimitInfo = getLrclibRateLimitInfo();
	if (rateLimitInfo.rateLimited) {
		console.warn(`[LRCLIB] Search blocked by active cooldown (${rateLimitInfo.retryAfter} min remaining)`);
		return {
			rateLimited: true,
			statusCode: 503,
			retryAfter: rateLimitInfo.retryAfter,
			results: []
		};
	}

	const extensionStoreUrl = "https://chromewebstore.google.com/detail/youtube-freemium/pgafgbgnfoiookabcmhjeajkfmmbipnm";
	const myHeaders = new Headers();
	myHeaders.append("X-User-Agent", `Youtube Freemium (${extensionStoreUrl})`);
	myHeaders.append("Lrclib-Client", `Youtube Freemium (${extensionStoreUrl})`);

	const { cleanQuery, trackName, artistName, hasDashSeparator } = parseSongArtistQuery(query);
	if (!cleanQuery) return [];

	const url = (hasDashSeparator && trackName && artistName)
		? `https://lrclib.net/api/search?track_name=${encodeURIComponent(trackName)}&artist_name=${encodeURIComponent(artistName)}`
		: `https://lrclib.net/api/search?q=${encodeURIComponent(cleanQuery)}`;

	console.log('[LRCLIB] Searching records:', url);

	try {
		const response = await fetch(url, {
			method: "GET",
			headers: myHeaders,
			signal
		});

		let parsedBody = null;
		try {
			parsedBody = await response.json();
		} catch (e) {
			parsedBody = null;
		}

		const cooldown = extractLrclibCooldown(response, parsedBody);
		if (cooldown) {
			console.warn(`[LRCLIB] Service unavailable / rate limited (${response.status}). Retry-After: ${cooldown.retryAfter}m`);
			return {
				...cooldown,
				results: []
			};
		}

		return Array.isArray(parsedBody) ? parsedBody : [];
	} catch (error) {
		console.warn('[LRCLIB] Search error or aborted:', error);
		return [];
	}
}

/**
 * Fetches a single LRCLIB lyrics record by ID (used for retrieving full lyricsfile if needed)
 * @param {number|string} id - Record ID
 * @param {AbortSignal} [signal] - Optional abort signal
 * @returns {Promise<Object|null>}
 */
export async function fetchLrclibRecordById(id, signal) {
	if (!id) return null;
	const rateLimitInfo = getLrclibRateLimitInfo();
	if (rateLimitInfo.rateLimited) {
		return { rateLimited: true, statusCode: 503, retryAfter: rateLimitInfo.retryAfter };
	}

	const extensionStoreUrl = "https://chromewebstore.google.com/detail/youtube-freemium/pgafgbgnfoiookabcmhjeajkfmmbipnm";
	const myHeaders = new Headers();
	myHeaders.append("X-User-Agent", `Youtube Freemium (${extensionStoreUrl})`);
	myHeaders.append("Lrclib-Client", `Youtube Freemium (${extensionStoreUrl})`);

	try {
		const response = await fetch(`https://lrclib.net/api/get/${id}`, {
			method: "GET",
			headers: myHeaders,
			signal
		});

		let parsedBody = null;
		try {
			parsedBody = await response.json();
		} catch (e) {
			parsedBody = null;
		}

		const cooldown = extractLrclibCooldown(response, parsedBody);
		if (cooldown) {
			console.warn('[LRCLIB] Service unavailable (503/429) on fetch by id. Retry-After:', cooldown.retryAfter);
			return cooldown;
		}

		if (response.ok && parsedBody) {
			return parsedBody;
		}
		return null;
	} catch (error) {
		console.warn('[LRCLIB] Failed to fetch record by id:', id, error);
		return null;
	}
}

/**
 * Helper to parse a mm:ss.xx timestamp to numeric seconds
 */
export function timestampToSeconds(ts) {
	if (!ts) return 0;
	const parts = String(ts).split(':');
	if (parts.length === 2) {
		return parseInt(parts[0], 10) * 60 + parseFloat(parts[1]);
	}
	return parseFloat(ts) || 0;
}

/**
 * Determines the synchronization tier of a search result item.
 * Tier 2: Word-level synced lyrics (hasWordSync: true or wordSynced: true)
 * Tier 1: Line-by-line synced lyrics (syncedLyrics exists or synced: true)
 * Tier 0: Plain lyrics or instrumental
 */
export function getSyncTier(item) {
	if (!item) return 0;
	if (item.hasWordSync === true || item.wordSynced === true) return 2;
	if (typeof item.syncedLyrics === 'string' && item.syncedLyrics.trim().length > 0) return 1;
	if (item.synced === true) return 1;
	return 0;
}

/**
 * Sorts lyrics search results with wordSynced at the very top of the list,
 * followed by duration closeness to the video, synced lyrics, and plain lyrics.
 */
export function sortResultsByDuration(results, videoDuration = 0) {
	if (!Array.isArray(results)) return [];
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

/**
 * In-memory search results cache with TTL and LRU eviction.
 * Does NOT use localStorage or persistent storage.
 */
export class SearchMemoryCache {
	constructor(maxEntries = 100, defaultTtlMs = 240000) {
		this.cache = new Map();
		this.maxEntries = maxEntries;
		this.defaultTtlMs = defaultTtlMs; // 4 minutes default (standard song length)
	}

	_normalizeKey(query) {
		return typeof query === 'string'
			? query.trim().toLowerCase().replace(/\s+/g, ' ')
			: '';
	}

	get(query) {
		const key = this._normalizeKey(query);
		if (!key) return null;

		const entry = this.cache.get(key);
		if (!entry) return null;

		if (Date.now() > entry.expiry) {
			this.cache.delete(key);
			return null;
		}

		// Refresh position in Map for LRU
		this.cache.delete(key);
		this.cache.set(key, entry);
		return entry.results;
	}

	set(query, results, ttlMs) {
		const key = this._normalizeKey(query);
		if (!key || !Array.isArray(results)) return;

		const ttl = typeof ttlMs === 'number' && ttlMs > 0 ? ttlMs : this.defaultTtlMs;
		const expiry = Date.now() + ttl;

		// Evict oldest entry if at capacity
		if (this.cache.size >= this.maxEntries && !this.cache.has(key)) {
			const oldestKey = this.cache.keys().next().value;
			this.cache.delete(oldestKey);
		}

		this.cache.set(key, {
			results,
			expiry,
			createdAt: Date.now()
		});
	}

	has(query) {
		return this.get(query) !== null;
	}

	clear() {
		this.cache.clear();
	}
}

export const searchMemoryCache = new SearchMemoryCache(100, 240000);

/**
 * Normalizes and consolidates word-sync lyrics.
 * If raw lyrics contain full lines followed by individual fragmented word lines (e.g. from LRCLIB YAML misparsing),
 * this detects the fragmentation and collapses the word lines into wordsArray on the parent line.
 *
 * @param {Array} rawLyrics - Array of [ timestampStr, text, wordsArray ]
 * @returns {Array} Consolidated array with word sync restored
 */
export function normalizeWordSyncLyrics(rawLyrics) {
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

		// If line already has words populated, keep as is
		if (Array.isArray(existingWords) && existingWords.length > 0) {
			consolidated.push(item);
			i++;
			continue;
		}

		// Check if subsequent items are fragmented words of this line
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

			const wordStart = timestampToSeconds(nextItem[0]);
			candidateWords.push({
				text: nextWordText,
				start: wordStart,
				end: 0
			});

			if (normAcc === normLine) {
				// Perfect match: reconstructed the whole line from word fragments
				break;
			}

			j++;
		}

		const normLine = lineText.toLowerCase().replace(/[\s\p{P}]/gu, '');
		const normAcc = accumulated.toLowerCase().replace(/[\s\p{P}]/gu, '');

		if (candidateWords.length > 1 && normAcc === normLine) {
			// Fill word ends
			for (let w = 0; w < candidateWords.length; w++) {
				if (w + 1 < candidateWords.length) {
					candidateWords[w].end = candidateWords[w + 1].start;
				} else {
					const nextLineStart = (j + 1 < rawLyrics.length && rawLyrics[j + 1][0])
						? timestampToSeconds(rawLyrics[j + 1][0])
						: candidateWords[w].start + 1.0;
					candidateWords[w].end = Math.max(candidateWords[w].start + 0.3, nextLineStart);
				}
			}

			consolidated.push([ts, item[1], candidateWords]);
			i = j + 1; // Skip the absorbed word fragments
		} else {
			consolidated.push(item);
			i++;
		}
	}

	return consolidated;
}

/**
 * Parses Lyricsfile YAML format into lines with word timestamps
 * Returns array of [ timestampStr, lineText, wordsArray ]
 * wordsArray = [ { text, start, end } ] in seconds
 * @param {string} yamlStr - Raw lyricsfile YAML string
 * @returns {Array}
 */
export function parseLyricsfileYaml(yamlStr) {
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
		// Unescape doubled single quotes ('' -> ')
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
			// If inside words section and indented deeper than the line, this is a word item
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

			// Otherwise, it is a new line item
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

	// Post-processing: fill missing end times for words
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

const albumColorCache = new Map();

/**
 * Extracts 3 distinct prominent colors from a loaded image element.
 * @param {HTMLImageElement} img
 * @returns {{ bubbleColors: string[], backgroundColor: string }}
 */
export function extractProminentColors(img) {
	const width = img.naturalWidth || img.width || 0;
	const height = img.naturalHeight || img.height || 0;
	if (!width || !height) {
		return { bubbleColors: [], backgroundColor: '#f0f4f8' };
	}

	const canvas = document.createElement('canvas');
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) {
		return { bubbleColors: [], backgroundColor: '#f0f4f8' };
	}

	// Downscale canvas for performance
	const scale = Math.min(80 / width, 80 / height, 1);
	canvas.width = Math.max(1, Math.round(width * scale));
	canvas.height = Math.max(1, Math.round(height * scale));

	ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

	const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
	const colorCounts = {};
	const allCounts = {};

	const colorQuantization = 12;

	for (let i = 0; i < imageData.length; i += 4) {
		const r = imageData[i];
		const g = imageData[i + 1];
		const b = imageData[i + 2];
		const a = imageData[i + 3];

		if (a < 128) continue;

		const r_q = Math.min(255, Math.round(r / colorQuantization) * colorQuantization);
		const g_q = Math.min(255, Math.round(g / colorQuantization) * colorQuantization);
		const b_q = Math.min(255, Math.round(b / colorQuantization) * colorQuantization);

		const colorKey = `${r_q},${g_q},${b_q}`;
		allCounts[colorKey] = (allCounts[colorKey] || 0) + 1;

		const brightness = (r * 299 + g * 587 + b * 114) / 1000;
		const maxC = Math.max(r, g, b);
		const minC = Math.min(r, g, b);
		const saturation = maxC === 0 ? 0 : (maxC - minC) / maxC;
		if (brightness > 32 && brightness < 235 && saturation > 0.16) {
			colorCounts[colorKey] = (colorCounts[colorKey] || 0) + 1;
		}
	}

	const activeCounts = Object.keys(colorCounts).length >= 3 ? colorCounts : allCounts;
	const sortedColors = Object.keys(activeCounts)
		.map(key => ({
			color: key.split(',').map(Number),
			count: activeCounts[key]
		}))
		.sort((a, b) => b.count - a.count);

	const colorDistance = (c1, c2) => Math.hypot(c1[0] - c2[0], c1[1] - c2[1], c1[2] - c2[2]);

	const selected = [];
	for (const entry of sortedColors) {
		if (selected.length >= 3) break;
		if (selected.every(s => colorDistance(s, entry.color) >= 48)) {
			selected.push(entry.color);
		}
	}
	for (const entry of sortedColors) {
		if (selected.length >= 3) break;
		if (!selected.some(s => s[0] === entry.color[0] && s[1] === entry.color[1] && s[2] === entry.color[2])) {
			selected.push(entry.color);
		}
	}

	const bubbleColors = selected.map(c => `rgb(${c.join(',')})`);

	let backgroundColor = '#f0f4f8';
	const lightestColor = sortedColors.find(c => {
		const [r, g, b] = c.color;
		return ((r * 299 + g * 587 + b * 114) / 1000) > 200;
	});

	if (lightestColor) {
		backgroundColor = `rgb(${lightestColor.color.join(',')})`;
	} else if (sortedColors.length > 0) {
		const [r, g, b] = sortedColors[0].color;
		backgroundColor = `rgb(${Math.min(255, r + 80)}, ${Math.min(255, g + 80)}, ${Math.min(255, b + 80)})`;
	}

	return { bubbleColors, backgroundColor };
}

/**
 * Loads an image URL with CORS and extracts 3 prominent colors, caching results in memory.
 * @param {string} imageUrl
 * @returns {Promise<{ bubbleColors: string[], backgroundColor: string } | null>}
 */
export async function extractProminentColorsFromUrl(imageUrl) {
	if (!imageUrl || typeof imageUrl !== 'string') return null;
	if (albumColorCache.has(imageUrl)) {
		return albumColorCache.get(imageUrl);
	}

	return new Promise((resolve) => {
		const img = new Image();
		img.crossOrigin = 'anonymous';
		img.onload = () => {
			try {
				const result = extractProminentColors(img);
				if (result.bubbleColors.length > 0) {
					if (albumColorCache.size >= 50) {
						const oldestKey = albumColorCache.keys().next().value;
						albumColorCache.delete(oldestKey);
					}
					albumColorCache.set(imageUrl, result);
					resolve(result);
				} else {
					resolve(null);
				}
			} catch (e) {
				resolve(null);
			}
		};
		img.onerror = () => resolve(null);
		img.src = imageUrl;
	});
}

export async function findLyricsfromSources(tabId, source, val, channel, signal) {
	var result;

	switch (source) {
		case 'BING': {
			result = await searchBing(tabId, val, channel, signal)
			break;
		}
		case 'A2Z': {
			result = await searchA2Z(tabId, val, channel, signal)
			break;
		}
		case 'LRCLIB': {
			result = await searchLRCLIB(tabId, val, channel, signal)
			break;
		}
		default: {
			const lrclibRes = await searchLRCLIB(tabId, val, channel, signal);
			result = lrclibRes;
			const lrclibParsed = (!isEmpty(lrclibRes?.[0]?.result)) ? JSON.parse(lrclibRes[0].result) : null;
			if (!lrclibParsed || lrclibParsed.message === 'NOK') {
				result = await searchA2Z(tabId, val, channel, signal);
				if (isEmpty(result?.[0]?.result) || JSON.parse(result[0].result).message === 'NOK') {
					result = await searchBing(tabId, val, channel, signal);
				}
				// If fallback sources also failed and LRCLIB was rate-limited / 503, preserve LRCLIB cooldown info
				if ((isEmpty(result?.[0]?.result) || JSON.parse(result[0].result).message === 'NOK') && lrclibParsed?.rateLimited) {
					result = lrclibRes;
				}
			}
		}
	}

	return result;
}

async function searchLRCLIB(tabId, name, channel, signal) {

	if (name.includes(channel)) {
		name = name.replace(channel, '')
	}

	const rateLimitInfo = getLrclibRateLimitInfo();
	if (rateLimitInfo.rateLimited) {
		console.warn(`[LRCLIB] searchLRCLIB blocked by active cooldown (${rateLimitInfo.retryAfter}m remaining)`);
		return [{ result: JSON.stringify({ lyrics: [], message: 'NOK', source: 'LRCLIB', synced: false, statusCode: 503, rateLimited: true, retryAfter: rateLimitInfo.retryAfter }) }];
	}

	try {
		const res = await searchLrclibdotnet(name, channel, signal);
		const response = await res.text();
		let parsedResp = null;
		try {
			parsedResp = JSON.parse(response);
		} catch (e) {
			parsedResp = null;
		}

		const cooldown = extractLrclibCooldown(res, parsedResp);
		if (cooldown) {
			console.warn(`[LRCLIB] Service unavailable / rate limited (${res.status}). Retry-After: ${cooldown.retryAfter}m`);
			return [{ result: JSON.stringify({ lyrics: [], message: 'NOK', source: 'LRCLIB', synced: false, statusCode: 503, rateLimited: true, retryAfter: cooldown.retryAfter }) }];
		}

		if (!res.ok) {
			console.warn(`[LRCLIB] Request failed with status ${res.status}`);
			return [{ result: JSON.stringify({ lyrics: [], message: 'NOK', source: 'LRCLIB', synced: false }) }];
		}

		return await chrome.scripting.executeScript({
			target: { tabId },
			function: (resp) => {
				var respObj;
				try {
					respObj = JSON.parse(resp);
				} catch (e) {
					return JSON.stringify({ lyrics: [], message: 'NOK', source: 'LRCLIB', synced: false });
				}
				if (respObj?.statusCode === 503 || respObj?.statusCode === 429) {
					return JSON.stringify({ lyrics: [], message: 'NOK', source: 'LRCLIB', synced: false, statusCode: 503, rateLimited: true, retryAfter: 1 });
				}
				var lyrics = []
				var message = 'NOK'
				var source = 'LRCLIB'
				var synced = false
				var name = respObj?.name

				if ((name && name != 'TrackNotFound') && respObj?.plainLyrics != null) {
					message = 'OK'
					synced = respObj.syncedLyrics != null
				}
				if (message == 'OK' && synced) {
					lyrics = respObj.syncedLyrics?.replaceAll('[', '').split('\n').map(line => line.split(']'))
					lyrics = sanitizeAndInsertLyrics(lyrics)
				}
				else if (message == 'OK' && !synced) {
					lyrics = respObj.plainLyrics.split('\n')
				}

			function isValidTimestamp(timestamp) {
				const pattern = /^\d{1,2}:\d{1,2}\.\d{2,3}$/;
				return pattern.test(timestamp);
			}

			function sanitizeAndInsertLyrics(lyrics) {
				const sortedLyrics = [];

				//remove metadata
				lyrics = lyrics.filter(line => {
					if (line[0] && isValidTimestamp(line[0])) {
						return true;
					}
				})

				lyrics.forEach(line => {
					// Safety check
					if (!Array.isArray(line) || line.length < 2) return;

					const lyricText = line[line.length - 1];
					const timestamps = line.slice(0, -1);

					timestamps.forEach(ts => {
						if (!isValidTimestamp(ts)) return;

						const insertIndex = sortedLyrics.findIndex(item => ts.localeCompare(item[0]) < 0);

						if (insertIndex === -1) {
							sortedLyrics.push([ts, lyricText]);
						} else {
							sortedLyrics.splice(insertIndex, 0, [ts, lyricText]);
						}
					});
				});

				return sortedLyrics;
			};

			var r = { lyrics, message, source, synced }
			return JSON.stringify(r)
		},
		args: [response]
	});
	} catch (error) {
		console.warn('[LRCLIB] Search error or aborted:', error);
		return [{ result: JSON.stringify({ lyrics: [], message: 'NOK', source: 'LRCLIB', synced: false }) }];
	}
}

async function searchBing(tabId, name, channel, signal) {
	var myHeaders = {
		'accept-language': 'en-US,en-IN;q=0.9,en;q=0.8',
		'cache-control': 'no-cache',
		'dnt': '1',
		'pragma': 'no-cache',
		'priority': 'u=0, i',
		'sec-ch-ua-bitness': '"64"',
		'sec-ch-ua-full-version': '"124.0.6367.208"',
		'sec-ch-ua-full-version-list': '"Chromium";v="124.0.6367.208", "Google Chrome";v="124.0.6367.208", "Not-A.Brand";v="99.0.0.0"',
		'sec-ch-ua-mobile': '?1',
		'sec-ch-ua-model': '"Nexus 5"',
		'sec-ch-ua-platform': '"Android"',
		'sec-ch-ua-platform-version': '"6.0"',
		'sec-fetch-dest': 'document',
		'sec-fetch-mode': 'navigate',
		'sec-fetch-site': 'same-origin',
		'user-agent': 'Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
	}

	var requestOptions = {
		method: 'GET',
		headers: myHeaders,
		redirect: 'follow',
		signal
	};

	var mq = encodeURIComponent(queryBuilder(name, channel))
	var url = `https://www.bing.com/search?q=${mq}`
	console.log('searching bing : ', url)
	var response = await (await fetch(url, requestOptions)).text();

	//Handle not found
	return await chrome.scripting.executeScript({
		target: { tabId },
		function: (resp, selectors) => {
			var lyrics = []
			var message = ''
			var source = 'BING'
			var synced = false
			const parser = new DOMParser();
			// Remove <base> tag to avoid CSP violation
			const sanitizedResp = resp.replace(/<base\b[^>]*>/gi, '');
			const doc = parser.parseFromString(sanitizedResp, 'text/html');
			var lyricBody = doc.querySelector(selectors.LYRIC_BODY)
			var lContainer = lyricBody ? doc.querySelectorAll(selectors.VERSES) : doc.querySelectorAll(selectors.VERSES_ALT)
			const b_TopTitle = doc.querySelector(selectors.TOP_TITLE)

			//Alternate container
			if (b_TopTitle && b_TopTitle.textContent === "Lyrics") {
				lContainer = doc.querySelector(selectors.TAC_FACTS)
			}

			if (lContainer != null && Object.keys(lContainer).length != 0) {
				message = 'OK'

				var raw = ''
				lContainer.forEach(verse => raw += verse.innerHTML)
				if (raw.length > 0) {
					var wd = raw.replaceAll(/<\/?div[^>]*>/g, '');
					lyrics = wd.split('<br>').map(line => line.trim()).filter(Boolean);
				}
				else {
					message = 'NOK'
				}
			}
			else {
				message = 'NOK'
			}

			var r = { lyrics, message, source, synced }
			return JSON.stringify(r)
		},
		args: [response, SCRAPER_SELECTORS.BING]
	});
}

async function searchA2Z(tabId, name, channel, signal) {
	const requestOptions = {
		method: "GET",
		redirect: "follow",
		signal
	};

	const rawName = String(name || '');
	const rawChannel = String(channel || '');

	const fetchAndParseA2Z = async (url) => {
		try {
			console.log('searching A2Z : ', url);
			const response = await fetch(encodeURI(url), requestOptions);
			if (!response.ok) {
				return [{ result: JSON.stringify({ lyrics: [], message: 'NOK', source: 'A2Z', synced: false }) }];
			}
			const page = await response.text();
			if (!tabId) {
				return [{ result: JSON.stringify({ lyrics: [], message: 'NOK', source: 'A2Z', synced: false }) }];
			}
			return await chrome.scripting.executeScript({
				target: { tabId },
				function: (resp, selectors) => {
					var lyrics = [];
					var message = '';
					var source = 'A2Z';
					var synced = false;
					var trackName = '';
					var artistName = '';
					const parser = new DOMParser();
					const sanitizedResp = resp.replace(/<base\b[^>]*>/gi, '');
					const doc = parser.parseFromString(sanitizedResp, 'text/html');

					const artistHeader = doc.querySelector('.lyricsh h2');
					if (artistHeader) {
						artistName = artistHeader.textContent.replace(/\s*Lyrics\s*$/i, '').trim();
					}

					let look = true;
					let raw = '';
					let refDiv = doc.querySelector(selectors.RINGTONE);
					if (refDiv && refDiv.nextElementSibling) {
						while (look && refDiv.nextElementSibling) {
							refDiv = refDiv.nextElementSibling;
							if (refDiv.tagName === 'B' && !trackName) {
								trackName = refDiv.textContent.replace(/^["']|["']$/g, '').trim();
							}
							if (refDiv.tagName === 'DIV') {
								look = false;
								raw = refDiv.textContent;
							}
						}
						var wd = raw.replaceAll(/<\/?div[^>]*>/g, '');
						lyrics = wd.split('\n').map(line => line.trim()).filter(Boolean);
					}

					message = (lyrics != undefined && lyrics.length > 0) ? "OK" : "NOK";
					return JSON.stringify({ lyrics, message, source, synced, trackName, artistName });
				},
				args: [page, SCRAPER_SELECTORS.A2Z]
			});
		} catch (e) {
			return [{ result: JSON.stringify({ lyrics: [], message: 'NOK', source: 'A2Z', synced: false }) }];
		}
	};

	const primaryUrl = generateA2ZLyricsUrl(rawName, rawChannel, false);
	let res = await fetchAndParseA2Z(primaryUrl);
	let parsed = (!isEmpty(res?.[0]?.result)) ? JSON.parse(res[0].result) : null;

	if ((!parsed || parsed.message === 'NOK') && /\(.*?\)/.test(rawName)) {
		const altUrl = generateA2ZLyricsUrl(rawName, rawChannel, true);
		if (altUrl !== primaryUrl) {
			res = await fetchAndParseA2Z(altUrl);
		}
	}

	return res;
}

/**
 * Searches A2Z Lyrics for the search bar dropdown and returns formatted search record(s).
 */
export async function searchA2ZRecords(tabId, query, fallbackArtist = '', signal) {
	if (!tabId || !query) return [];
	const { cleanQuery, trackName, artistName, hasDashSeparator } = parseSongArtistQuery(query);
	let targetTrack = trackName;
	let targetArtist = artistName;

	if (!hasDashSeparator) {
		const sepMatch = cleanQuery.match(/^(.+?)\s*(?:\||\/|,|:|\bby\b)\s*(.+)$/i);
		if (sepMatch) {
			targetTrack = sepMatch[1].trim();
			targetArtist = sepMatch[2].trim();
		} else if (fallbackArtist) {
			targetTrack = cleanQuery;
			targetArtist = fallbackArtist;
		}
	}

	if (!targetTrack || !targetArtist) return [];

	try {
		const res = await searchA2Z(tabId, targetTrack, targetArtist, signal);
		const parsed = (!isEmpty(res?.[0]?.result)) ? JSON.parse(res[0].result) : null;
		if (parsed && parsed.message === 'OK' && Array.isArray(parsed.lyrics) && parsed.lyrics.length > 0) {
			return [{
				id: `a2z-${Date.now()}`,
				trackName: parsed.trackName || targetTrack,
				artistName: parsed.artistName || targetArtist,
				albumName: 'AZLyrics',
				plainLyrics: parsed.lyrics.join('\n'),
				syncedLyrics: null,
				hasWordSync: false,
				source: 'A2Z'
			}];
		}
	} catch (e) {
		console.warn('[A2Z] Search error:', e);
	}
	return [];
}

/**
 * Normalizes a song title by stripping extraneous bracketed/parenthetical descriptors and noise.
 */
export function normalizeSongTitle(str) {
	return String(str || '')
		.toLowerCase()
		.replace(/[\u2010-\u2015\u2212]/g, '-')
		.replace(/\[[^\]]*\]/g, ' ')
		.replace(/\((?:(?:\d{4}\s*)?remaster(?:ed)?(?:\s*(?:version|\d+))?|official\s*(?:video|audio|music\s*video|lyric\s*video)?|lyrics?|visualizer|audio|hd|4k)[^\)]*\)/gi, ' ')
		.replace(/\b(official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|remastered|remaster)\b/gi, ' ')
		.replace(/\b(feat|ft)\b\.?[^\s-]+/gi, ' ')
		.replace(/[^\p{L}\p{N}\s]/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * Normalizes an artist or channel name by stripping common platform suffixes.
 */
export function normalizeArtistName(str) {
	return String(str || '')
		.toLowerCase()
		.replace(/[\u2010-\u2015\u2212]/g, '-')
		.replace(/\s*-\s*topic$/i, '')
		.replace(/vevo$/i, '')
		.replace(/[^\p{L}\p{N}\s]/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * Calculates a lexical similarity score between two (title, artist) pairs.
 * Returns a value between 0.0 and 1.0.
 */
export function calculateLexicalScore(targetTitle, targetArtist, candidateTitle, candidateArtist) {
	let tTitle = targetTitle || '';
	let tArtist = targetArtist || '';
	if (!tArtist && tTitle.includes(' - ')) {
		const parts = tTitle.split(/\s+-\s+/);
		if (parts.length >= 2) {
			tTitle = parts[0];
			tArtist = parts.slice(1).join(' - ');
		}
	}

	let cTitle = candidateTitle || '';
	let cArtist = candidateArtist || '';
	if (!cArtist && cTitle.includes(' - ')) {
		const parts = cTitle.split(/\s+-\s+/);
		if (parts.length >= 2) {
			cTitle = parts[0];
			cArtist = parts.slice(1).join(' - ');
		}
	}

	const normTTitle = normalizeSongTitle(tTitle);
	const normCTitle = normalizeSongTitle(cTitle);
	if (!normTTitle || !normCTitle) return 0;

	// Title word token matching
	const tTokens = new Set(normTTitle.split(/\s+/).filter(t => t.length > 1));
	const cTokens = new Set(normCTitle.split(/\s+/).filter(t => t.length > 1));

	let titleScore = 0;
	if (normTTitle === normCTitle) {
		titleScore = 1.0;
	} else if (normTTitle.includes(normCTitle) || normCTitle.includes(normTTitle)) {
		const shorterLen = Math.min(normTTitle.length, normCTitle.length);
		const longerLen = Math.max(normTTitle.length, normCTitle.length);
		if (shorterLen / longerLen >= 0.75) {
			titleScore = 0.9;
		}
	}

	if (titleScore === 0 && tTokens.size > 0 && cTokens.size > 0) {
		let intersection = 0;
		for (const tok of tTokens) {
			if (cTokens.has(tok)) intersection++;
		}
		const union = new Set([...tTokens, ...cTokens]).size;
		titleScore = intersection / union;
	}

	if (titleScore < 0.6) return 0;

	// Artist matching
	const normTArtist = normalizeArtistName(tArtist);
	const normCArtist = normalizeArtistName(cArtist);

	let artistScore = 0.5; // Neutral if artist info is missing
	if (normTArtist && normCArtist) {
		if (normTArtist === normCArtist || normTArtist.includes(normCArtist) || normCArtist.includes(normTArtist)) {
			artistScore = 1.0;
		} else {
			const tArtTokens = new Set(normTArtist.split(/\s+/).filter(t => t.length > 1));
			const cArtTokens = new Set(normCArtist.split(/\s+/).filter(t => t.length > 1));
			let artInter = 0;
			for (const tok of tArtTokens) {
				if (cArtTokens.has(tok)) artInter++;
			}
			if (tArtTokens.size > 0 && artInter > 0) {
				artistScore = artInter / Math.min(tArtTokens.size, cArtTokens.size);
			} else {
				// Artists are known and completely different: never match!
				return 0;
			}
		}
	} else if (!normTArtist || !normCArtist) {
		artistScore = 0.5;
	}

	return (titleScore * 0.7) + (artistScore * 0.3);
}

/**
 * Searches the entire local database for saved lyrics matching a song title and artist.
 * Enables cross-platform lyrics reuse between YouTube and YouTube Music when UIDs differ.
 *
 * @param {string} targetTitle - Title of the track
 * @param {string} targetArtist - Artist/channel of the track
 * @returns {Promise<object|null>} Matched saved object or null
 */
export async function findSavedLyricsByLexicalSearch(targetTitle, targetArtist) {
	if (!targetTitle) return null;

	return new Promise((resolve) => {
		chrome.storage.local.get(null, (allData) => {
			if (chrome.runtime.lastError || !allData) {
				resolve(null);
				return;
			}

			let bestMatch = null;
			let highestScore = 0;

			for (const [key, record] of Object.entries(allData)) {
				if (key === 'yt-userPrefs' || !record || !record.lyrics || record.message !== 'OK') {
					continue;
				}

				const candidateTitle = record.title || '';
				const candidateArtist = record.channel || record.artist || '';

				const score = calculateLexicalScore(targetTitle, targetArtist, candidateTitle, candidateArtist);
				if (score >= 0.85 && score > highestScore) {
					highestScore = score;
					bestMatch = { ...record, originalUid: key };
				}
			}

			resolve(bestMatch);
		});
	});
}
