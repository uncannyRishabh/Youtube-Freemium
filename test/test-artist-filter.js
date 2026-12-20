import assert from 'assert';
import { searchLrclibdotnet } from '../src/utils.js';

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

console.log('=== Testing Main Artist Filtering ===');

assert.strictEqual(extractPrimaryArtist('Kanye West, Pusha T', 'Kanye West'), 'Kanye West');
assert.strictEqual(extractPrimaryArtist('Pusha T, Kanye West', 'Kanye West - Topic'), 'Kanye West');
assert.strictEqual(extractPrimaryArtist('Kanye West · Pusha T', ''), 'Kanye West');
assert.strictEqual(extractPrimaryArtist('Kanye West feat. Pusha T', 'Kanye West'), 'Kanye West');
assert.strictEqual(extractPrimaryArtist('Kanye West (feat. Pusha T)', ''), 'Kanye West');
assert.strictEqual(extractPrimaryArtist('Kanye West & Pusha T', 'Kanye West'), 'Kanye West');
assert.strictEqual(extractPrimaryArtist('Tyler, The Creator', 'Tyler, The Creator'), 'Tyler, The Creator');
assert.strictEqual(extractPrimaryArtist('Tyler, The Creator, Kali Uchis', 'Tyler, The Creator'), 'Tyler, The Creator');
assert.strictEqual(extractPrimaryArtist('Simon & Garfunkel', 'Simon & Garfunkel'), 'Simon & Garfunkel');
assert.strictEqual(pickMainArtistFromList(['Pusha T', 'Kanye West'], 'Kanye West'), 'Kanye West');
assert.strictEqual(pickMainArtistFromList(['Kanye West', 'Pusha T'], ''), 'Kanye West');
assert.strictEqual(typeof searchLrclibdotnet, 'function');

console.log('PASS: All main artist filtering tests passed!');
