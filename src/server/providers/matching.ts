import type { MusicBrainzSearchResult } from '../../types.ts';

const EDITION_KEYWORDS = [
  'deluxe',
  'super deluxe',
  'expanded',
  'collector',
  'anniversary',
  'remaster',
  'remastered',
  'special edition',
  'bonus',
  'soundtrack',
  'original motion picture soundtrack',
  'original background score',
  'background score',
  'score',
  'ost',
  'live',
  'acoustic',
  'instrumental',
  'clean',
  'explicit',
  'alternate',
  'extended',
  'unplugged',
  'mono',
  'stereo',
];

const NOISY_TITLE_KEYWORDS = ['karaoke', 'tribute', 'lullaby', 'in the style of', '8-bit'];

export function normalizeMatchText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // Normalize common Indian composer initial variants (e.g. "A. R. Rahman" == "A.R. Rahman" == "AR Rahman")
    .replace(/\b([a-z])\.\s+([a-z])\./g, '$1$2')
    .replace(/\b([a-z])\.([a-z])\./g, '$1$2')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripEditionSuffix(normalizedTitle: string): string {
  return normalizedTitle
    .replace(
      /\b(original motion picture soundtrack|original background score|background score|motion picture soundtrack|soundtrack|deluxe edition|super deluxe|expanded edition|special edition|collectors edition|remastered|remaster|anniversary edition|bonus track version|bonus tracks|explicit|clean|ost|ep|single)\b/g,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function extractEditionSignature(rawTitle: string): string {
  const norm = normalizeMatchText(rawTitle);
  const found: string[] = [];
  for (const kw of EDITION_KEYWORDS) {
    if (norm.includes(kw)) {
      found.push(kw);
    }
  }
  return found.join('|');
}

function primaryTypeRank(type: string | null | undefined): number {
  switch ((type ?? '').toLowerCase()) {
    case 'album':
      return 3;
    case 'ep':
      return 2;
    case 'single':
      return 1;
    default:
      return 0;
  }
}

/**
 * Scores a candidate album against a raw user query using both title and artist,
 * handling punctuation, accents, alternate spacing, and Indian composer initials.
 */
export function scoreAlbumCandidate(
  query: string,
  candidate: Pick<MusicBrainzSearchResult, 'title' | 'artistName' | 'primaryType' | 'releaseDate'>,
): number {
  const qNorm = normalizeMatchText(query);
  if (!qNorm) return 0;

  const titleNorm = normalizeMatchText(candidate.title);
  const baseTitleNorm = stripEditionSuffix(titleNorm) || titleNorm;
  const artistNorm = normalizeMatchText(candidate.artistName);
  const combinedNorm = `${titleNorm} ${artistNorm}`.trim();
  const qTokens = qNorm.split(' ').filter((t) => t.length > 0);

  let score = 0;

  // Exact or core title match
  if (titleNorm === qNorm || baseTitleNorm === qNorm) {
    score += 75;
  } else if (artistNorm === qNorm) {
    score += 55;
  } else if (
    combinedNorm === qNorm ||
    `${artistNorm} ${titleNorm}` === qNorm ||
    `${baseTitleNorm} ${artistNorm}` === qNorm ||
    `${artistNorm} ${baseTitleNorm}` === qNorm
  ) {
    score += 95;
  } else {
    if (titleNorm.includes(qNorm) || baseTitleNorm.includes(qNorm)) {
      score += 45;
    } else if (titleNorm.startsWith(qNorm)) {
      score += 40;
    }
    if (artistNorm.includes(qNorm)) {
      score += 25;
    }
  }

  // Token coverage across both title and artist
  let matchedTokens = 0;
  let titleTokenHits = 0;
  let artistTokenHits = 0;
  for (const token of qTokens) {
    const inTitle = titleNorm.includes(token);
    const inArtist = artistNorm.includes(token);
    if (inTitle || inArtist) {
      matchedTokens += 1;
      if (inTitle) titleTokenHits += 1;
      if (inArtist) artistTokenHits += 1;
    }
  }

  const coverage = qTokens.length > 0 ? matchedTokens / qTokens.length : 0;
  score += Math.round(coverage * 35);

  if (titleTokenHits > 0 && artistTokenHits > 0) {
    score += 22;
  }
  if (matchedTokens === qTokens.length && qTokens.length >= 2) {
    score += 18;
  }

  // Prefer full studio Albums slightly over EPs/Singles when relevance is close
  score += primaryTypeRank(candidate.primaryType) * 4;

  // Lightly penalize karaoke/tribute/cover noise unless the user asked for it
  for (const noisy of NOISY_TITLE_KEYWORDS) {
    if ((titleNorm.includes(noisy) || artistNorm.includes(noisy)) && !qNorm.includes(noisy)) {
      score -= 35;
    }
  }

  // Slight tie-break favoring concise base titles when edition wasn't requested
  if (titleNorm === baseTitleNorm && score >= 60) {
    score += 3;
  }

  return Math.max(0, Math.min(150, score));
}

/**
 * Ranks and deduplicates results from a single provider.
 * Preserves distinct editions (e.g. Deluxe vs Standard, Soundtrack vs Background Score,
 * EP vs Album, different release years) while removing exact duplicates.
 */
export function rankAndDeduplicateResults(
  query: string,
  results: MusicBrainzSearchResult[],
): MusicBrainzSearchResult[] {
  const scored = results.map((item) => ({
    ...item,
    score: scoreAlbumCandidate(query, item),
  }));

  const sorted = scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const typeDiff = primaryTypeRank(b.primaryType) - primaryTypeRank(a.primaryType);
    if (typeDiff !== 0) return typeDiff;
    // Older/original release date slightly preferred when exact match scores tie
    const yearA = a.releaseDate?.slice(0, 4) || '9999';
    const yearB = b.releaseDate?.slice(0, 4) || '9999';
    if (yearA !== yearB) return yearA < yearB ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  const seenProviderIds = new Set<string>();
  const seenEditions = new Set<string>();
  const deduped: MusicBrainzSearchResult[] = [];

  for (const item of sorted) {
    if (seenProviderIds.has(item.musicbrainzReleaseGroupId)) continue;
    seenProviderIds.add(item.musicbrainzReleaseGroupId);

    const year = item.releaseDate?.slice(0, 4) || '';
    const editionSig = extractEditionSignature(item.title);
    const typeNorm = (item.primaryType ?? '').toLowerCase();
    const editionKey = [
      normalizeMatchText(item.title),
      normalizeMatchText(item.artistName),
      editionSig,
      typeNorm,
      year,
      item.trackCount ?? '',
    ].join('|');

    if (seenEditions.has(editionKey)) continue;
    seenEditions.add(editionKey);
    deduped.push(item);
  }

  return deduped;
}

/**
 * Checks whether a provider returned at least one genuinely relevant result so
 * irrelevant/garbage hits trigger fallback cleanly instead of hiding real albums.
 */
export function hasRelevantResult(query: string, results: MusicBrainzSearchResult[]): boolean {
  if (results.length === 0) return false;
  const qNorm = normalizeMatchText(query);
  if (qNorm.length < 2) return false;
  const topScore = Math.max(...results.map((r) => scoreAlbumCandidate(query, r)));
  return topScore >= 35;
}
