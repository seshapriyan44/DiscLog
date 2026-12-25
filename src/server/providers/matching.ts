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

const COVER_OR_NOISE_PATTERNS = [
  ...NOISY_TITLE_KEYWORDS,
  'originally performed by',
  'made famous by',
  'cover version',
  'instrumental version',
  'piano tribute',
  'string quartet tribute',
];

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

const COMPILATION_TITLE_PATTERN =
  /\b(greatest hits|best of|anthology|compilation|essential|essentials|ultimate collection|the collection|top \d+ hits|now that s what i call|hits \d{4}|super hits|platinum collection|definitive collection|the highlights)\b/;

export function isCompilationAlbum(
  title: string,
  artistName: string,
  primaryType?: string | null,
): boolean {
  if ((primaryType ?? '').toLowerCase() === 'compilation') return true;
  if (normalizeMatchText(artistName) === 'various artists') return true;
  const titleNorm = normalizeMatchText(title);
  return COMPILATION_TITLE_PATTERN.test(titleNorm);
}

function queryRequestsCompilation(qNorm: string): boolean {
  return COMPILATION_TITLE_PATTERN.test(qNorm);
}

function queryRequestsSingle(qNorm: string): boolean {
  return /\bsingle\b/.test(qNorm);
}

const EDITION_QUERY_TOKENS = new Set([
  'deluxe',
  'super',
  'expanded',
  'collector',
  'collectors',
  'anniversary',
  'remaster',
  'remastered',
  'special',
  'edition',
  'bonus',
  'soundtrack',
  'ost',
  'score',
  'live',
  'acoustic',
  'instrumental',
  'explicit',
  'clean',
  'version',
  'mix',
]);

function primaryTypeRank(type: string | null | undefined): number {
  switch ((type ?? '').toLowerCase()) {
    case 'album':
      return 4;
    case 'ep':
      return 3;
    case 'compilation':
      return 2;
    case 'single':
      return 1;
    default:
      return 0;
  }
}

function isNumericToken(token: string): boolean {
  return /^\d+$/.test(token);
}

/**
 * Optimal string alignment (restricted Damerau-Levenshtein) distance.
 * Returns maxDistance + 1 immediately once every cell in a row exceeds maxDistance
 * so matching stays O(n * maxDistance) for typical short music tokens.
 */
function damerauLevenshteinBounded(a: string, b: string, maxDistance: number): number {
  if (a === b) return 0;
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDistance) return maxDistance + 1;
  if (lenA === 0) return lenB <= maxDistance ? lenB : maxDistance + 1;
  if (lenB === 0) return lenA <= maxDistance ? lenA : maxDistance + 1;

  let prevPrev: number[] = new Array(lenB + 1).fill(0);
  let prev: number[] = new Array(lenB + 1).fill(0);
  let curr: number[] = new Array(lenB + 1).fill(0);
  for (let j = 0; j <= lenB; j++) prev[j] = j;

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lenB; j++) {
      const cb = b.charCodeAt(j - 1);
      const cost = ca === cb ? 0 : 1;
      let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) {
        val = Math.min(val, prevPrev[j - 2] + 1);
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDistance) return maxDistance + 1;
    const swap = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = swap;
  }

  return prev[lenB] <= maxDistance ? prev[lenB] : maxDistance + 1;
}

/**
 * Returns similarity in [0, 1] when two normalized tokens qualify as an exact
 * or conservative typo match, or 0 otherwise.
 *
 * Thresholds:
 * - Numeric tokens (e.g. "505", "1989") & very short tokens (min len < 4 or max len < 5): exact only.
 * - maxLen 5–7: up to 1 edit and similarity >= 0.80 (e.g. "hury"↔"hurry", "abey"↔"abbey", "blond"↔"blonde").
 * - maxLen >= 8: up to 2 edits and similarity >= 0.75 (e.g. "dangrous"↔"dangerous", "alayipayuthey"↔"alaipayuthey").
 */
export function tokenFuzzySimilarity(queryToken: string, candidateToken: string): number {
  if (!queryToken || !candidateToken) return 0;
  if (queryToken === candidateToken) return 1;
  if (isNumericToken(queryToken) || isNumericToken(candidateToken)) return 0;

  const minLen = Math.min(queryToken.length, candidateToken.length);
  const maxLen = Math.max(queryToken.length, candidateToken.length);
  if (minLen < 4 || maxLen < 5) return 0;

  const maxDist = maxLen >= 8 ? 2 : 1;
  const minSim = maxLen >= 8 ? 0.75 : 0.8;
  const dist = damerauLevenshteinBounded(queryToken, candidateToken, maxDist);
  if (dist > maxDist) return 0;

  const sim = 1 - dist / maxLen;
  return sim >= minSim ? sim : 0;
}

interface TokenMatchQuality {
  matched: boolean;
  exact: boolean;
  similarity: number;
}

function matchTokenAgainstText(
  token: string,
  text: string,
  textTokens: string[],
  textTokenSet: Set<string>,
): TokenMatchQuality {
  if (!token || !text) return { matched: false, exact: false, similarity: 0 };

  if (token.length <= 2 || isNumericToken(token)) {
    const hit = textTokenSet.has(token);
    return { matched: hit, exact: hit, similarity: hit ? 1 : 0 };
  }

  if (textTokenSet.has(token)) {
    return { matched: true, exact: true, similarity: 1 };
  }

  // Allow exact word-prefix match (e.g. "remaster" -> "remastered") for tokens >= 4 chars,
  // avoiding false mid-word/suffix matches like "lights" inside "highlights".
  if (token.length >= 4 && textTokens.some((ct) => ct.startsWith(token))) {
    return { matched: true, exact: true, similarity: 1 };
  }

  let bestSim = 0;
  for (const candidateToken of textTokens) {
    const sim = tokenFuzzySimilarity(token, candidateToken);
    if (sim > bestSim) bestSim = sim;
  }

  if (bestSim > 0) {
    return { matched: true, exact: false, similarity: bestSim };
  }
  return { matched: false, exact: false, similarity: 0 };
}

function collapseSpacedInitials(tokens: string[]): string[] {
  const collapsed: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    if (tokens[i].length === 1) {
      let j = i;
      while (j < tokens.length && tokens[j].length === 1) {
        j += 1;
      }
      if (j - i >= 2) {
        collapsed.push(tokens.slice(i, j).join(''));
      } else {
        collapsed.push(tokens[i]);
      }
      i = j;
    } else {
      collapsed.push(tokens[i]);
      i += 1;
    }
  }
  return collapsed;
}

interface FieldMatchAnalysis {
  qTokens: string[];
  exactWholeMatch: boolean;
  matchedCount: number;
  exactCount: number;
  fuzzyCount: number;
  titleHitCount: number;
  titleOnlyHitCount: number;
  artistHitCount: number;
  weightedCoverage: number;
  avgSimilarity: number;
  titleWordsAllMatched: boolean;
  unmatchedNonEditionTokens: number;
}

function analyzeTokensAgainstFields(
  query: string,
  title: string,
  artist: string,
  extraArtist?: string,
): FieldMatchAnalysis {
  const qNorm = normalizeMatchText(query);
  const titleNorm = normalizeMatchText(title);
  const baseTitleNorm = stripEditionSuffix(titleNorm) || titleNorm;
  const artistNorm = normalizeMatchText(artist);
  const extraArtistNorm = extraArtist ? normalizeMatchText(extraArtist) : '';
  const effectiveArtistNorm = extraArtistNorm ? `${artistNorm} ${extraArtistNorm}`.trim() : artistNorm;
  const combinedNorm = `${titleNorm} ${effectiveArtistNorm}`.trim();

  const exactWholeMatch =
    Boolean(qNorm) &&
    (titleNorm === qNorm ||
      baseTitleNorm === qNorm ||
      artistNorm === qNorm ||
      (Boolean(extraArtistNorm) && extraArtistNorm === qNorm) ||
      combinedNorm === qNorm ||
      `${effectiveArtistNorm} ${titleNorm}` === qNorm ||
      `${baseTitleNorm} ${effectiveArtistNorm}` === qNorm ||
      `${effectiveArtistNorm} ${baseTitleNorm}` === qNorm);

  const qTokens = collapseSpacedInitials(qNorm.split(' ').filter((t) => t.length > 0));
  const titleTokens = titleNorm.split(' ').filter(Boolean);
  const baseTitleTokens = baseTitleNorm.split(' ').filter(Boolean);
  const artistTokens = effectiveArtistNorm.split(' ').filter(Boolean);
  const titleTokenSet = new Set(titleTokens);
  const baseTitleTokenSet = new Set(baseTitleTokens);
  const artistTokenSet = new Set(artistTokens);

  let matchedCount = 0;
  let exactCount = 0;
  let fuzzyCount = 0;
  let titleHitCount = 0;
  let titleOnlyHitCount = 0;
  let artistHitCount = 0;
  let simSum = 0;

  for (const token of qTokens) {
    const tMatchFull = matchTokenAgainstText(token, titleNorm, titleTokens, titleTokenSet);
    const tMatchBase = matchTokenAgainstText(token, baseTitleNorm, baseTitleTokens, baseTitleTokenSet);
    const tMatch = tMatchBase.similarity >= tMatchFull.similarity ? tMatchBase : tMatchFull;
    const aMatch = matchTokenAgainstText(token, effectiveArtistNorm, artistTokens, artistTokenSet);

    if (tMatch.matched || aMatch.matched) {
      matchedCount += 1;
      const isExact = tMatch.exact || aMatch.exact;
      if (isExact) {
        exactCount += 1;
        simSum += 1;
      } else {
        fuzzyCount += 1;
        simSum += Math.max(tMatch.similarity, aMatch.similarity) * 0.72;
      }
      if (tMatch.matched) titleHitCount += 1;
      if (aMatch.matched) artistHitCount += 1;
      if (tMatch.matched && !aMatch.matched) titleOnlyHitCount += 1;
    }
  }

  // Check if all tokens of the base title were covered by the query (e.g. "Hury Up Tomorow")
  const titleWordsAllMatched =
    baseTitleTokens.length > 0 &&
    baseTitleTokens.every((t) => {
      const qTokenSet = new Set(qTokens);
      return matchTokenAgainstText(t, qNorm, qTokens, qTokenSet).matched;
    });

  // Track unmatched non-edition tokens so wrong-artist queries like "Hury Up Tomorow Drake"
  // are rejected even when the album title matches completely.
  let unmatchedNonEditionTokens = 0;
  for (const token of qTokens) {
    const tMatchFull = matchTokenAgainstText(token, titleNorm, titleTokens, titleTokenSet);
    const tMatchBase = matchTokenAgainstText(token, baseTitleNorm, baseTitleTokens, baseTitleTokenSet);
    const aMatch = matchTokenAgainstText(token, effectiveArtistNorm, artistTokens, artistTokenSet);
    if (!tMatchFull.matched && !tMatchBase.matched && !aMatch.matched && !EDITION_QUERY_TOKENS.has(token)) {
      unmatchedNonEditionTokens += 1;
    }
  }

  return {
    qTokens,
    exactWholeMatch,
    matchedCount,
    exactCount,
    fuzzyCount,
    titleHitCount,
    titleOnlyHitCount,
    artistHitCount,
    weightedCoverage: qTokens.length > 0 ? simSum / qTokens.length : 0,
    avgSimilarity: matchedCount > 0 ? simSum / matchedCount : 0,
    titleWordsAllMatched,
    unmatchedNonEditionTokens,
  };
}

function isAnalysisRelevant(
  analysis: FieldMatchAnalysis,
  score: number,
): boolean {
  const tokenCount = analysis.qTokens.length;
  if (tokenCount === 0) return false;
  if (analysis.exactWholeMatch) return true;

  // Single-token query: accept exact match or conservative fuzzy match against a long-enough token
  if (tokenCount === 1) {
    return analysis.matchedCount === 1 && score >= 35;
  }

  // Full multi-token coverage (exact or conservative fuzzy)
  if (analysis.matchedCount === tokenCount) {
    return score >= 35;
  }

  // Reject partial multi-token hits that only match artist tokens (or artist tokens repeated
  // inside the title, e.g. "Michael Jackson's Vision" for "Dangerous Michael Jackson").
  if (analysis.titleOnlyHitCount === 0) {
    return false;
  }

  // Reject queries with an unmatched non-edition token (likely a different artist, e.g.
  // "Hury Up Tomorow Drake" against The Weeknd) when no artist token matched.
  if (analysis.artistHitCount === 0 && analysis.unmatchedNonEditionTokens > 0) {
    return false;
  }

  const coverage = analysis.matchedCount / tokenCount;
  const titleCoverage = analysis.titleHitCount / tokenCount;
  if (coverage < 0.7) {
    return false;
  }

  return analysis.artistHitCount > 0 || (titleCoverage >= 0.75 && score >= 55);
}

/**
 * Returns true when a title or artist matches karaoke/tribute/cover noise
 * terms that were not explicitly requested in the normalized query.
 */
export function hasUnrequestedNoise(
  queryOrNorm: string,
  titleOrNorm: string,
  artistOrNorm: string,
): boolean {
  const qNorm = normalizeMatchText(queryOrNorm);
  const combined = `${normalizeMatchText(titleOrNorm)} ${normalizeMatchText(artistOrNorm)}`;
  return COVER_OR_NOISE_PATTERNS.some((kw) => combined.includes(kw) && !qNorm.includes(kw));
}

function scoreDirectAlbumMatch(
  query: string,
  candidate: Pick<MusicBrainzSearchResult, 'title' | 'artistName' | 'primaryType' | 'releaseDate'>,
): { score: number; analysis: FieldMatchAnalysis } {
  const qNorm = normalizeMatchText(query);
  const titleNorm = normalizeMatchText(candidate.title);
  const baseTitleNorm = stripEditionSuffix(titleNorm) || titleNorm;
  const artistNorm = normalizeMatchText(candidate.artistName);
  const combinedNorm = `${titleNorm} ${artistNorm}`.trim();

  const analysis = analyzeTokensAgainstFields(query, candidate.title, candidate.artistName);
  let score = 0;

  // Exact or core title match (always strictly higher than fuzzy-only matches)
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

  // Token coverage across both title and artist (fuzzy tokens get scaled credit below exact)
  score += Math.round(analysis.weightedCoverage * 35);

  if (analysis.titleHitCount > 0 && analysis.artistHitCount > 0) {
    score += analysis.fuzzyCount === 0 ? 22 : 16;
  }
  if (analysis.matchedCount === analysis.qTokens.length && analysis.qTokens.length >= 2) {
    score += analysis.fuzzyCount === 0 ? 18 : 10;
  }

  // Bonus for single-token / full-title conservative typo matches so they clear
  // relevance thresholds reliably without ever eclipsing exact matches.
  if (score < 50 && analysis.fuzzyCount > 0 && analysis.titleHitCount > 0 && analysis.titleWordsAllMatched) {
    score += 28;
  }

  // Prefer full studio Albums over EPs/Compilations/Singles when relevance is close
  score += primaryTypeRank(candidate.primaryType) * 3;

  // Mildly prefer non-compilation studio albums unless the query asks for a compilation
  if (
    isCompilationAlbum(candidate.title, candidate.artistName, candidate.primaryType) &&
    !queryRequestsCompilation(qNorm)
  ) {
    score -= 10;
  }

  // Penalize karaoke/tribute/cover noise unless the user asked for it
  if (hasUnrequestedNoise(qNorm, titleNorm, artistNorm)) {
    score -= 35;
  }

  // Slight tie-break favoring concise base titles when edition wasn't requested
  if (titleNorm === baseTitleNorm && score >= 60) {
    score += 3;
  }

  let finalScore = Math.max(0, Math.min(150, score));
  // Cap unrequested Single releases below canonical song-matched studio albums (~107)
  // and compilations (~86) so "Open Hearts - Single" or "Blinding Lights - Single"
  // never buries the parent full-length album (e.g. "Hurry Up Tomorrow", "After Hours").
  if ((candidate.primaryType ?? '').toLowerCase() === 'single' && !queryRequestsSingle(qNorm)) {
    finalScore = Math.min(finalScore, 82);
  }

  return { score: finalScore, analysis };
}

/**
 * Scores a parent album discovered via a song-title match.
 * Always scores strictly below exact direct album-title matches while ranking
 * canonical studio albums ahead of EPs, compilations, and singles.
 */
export function scoreSongMatchForAlbum(
  query: string,
  song: {
    trackName: string;
    collectionName: string;
    artistName: string;
    trackArtistName?: string;
    primaryType?: string | null;
    releaseDate?: string | null;
  },
): { score: number; analysis: FieldMatchAnalysis } {
  const qNorm = normalizeMatchText(query);
  const trackNorm = normalizeMatchText(song.trackName);
  const artistNorm = normalizeMatchText(song.trackArtistName ?? song.artistName);
  const analysis = analyzeTokensAgainstFields(
    query,
    song.trackName,
    song.artistName,
    song.trackArtistName,
  );

  // Song-title matches cap in a dedicated band below exact album-title matches
  let score = 38;
  const exactSongTitle = trackNorm === qNorm;
  const exactSongAndArtist =
    trackNorm &&
    artistNorm &&
    (qNorm === `${trackNorm} ${artistNorm}` || qNorm === `${artistNorm} ${trackNorm}`);

  if (exactSongAndArtist) {
    score += 42;
  } else if (exactSongTitle) {
    score += 32;
  } else {
    score += Math.round(analysis.weightedCoverage * 26);
    if (analysis.titleOnlyHitCount > 0 && analysis.artistHitCount > 0) {
      score += analysis.fuzzyCount === 0 ? 12 : 8;
    }
    if (analysis.matchedCount === analysis.qTokens.length && analysis.qTokens.length >= 2) {
      score += analysis.fuzzyCount === 0 ? 8 : 4;
    }
  }

  // Canonical album preference: Studio Album > EP > Compilation > Single
  const isComp = isCompilationAlbum(song.collectionName, song.artistName, song.primaryType);
  const typeNorm = (song.primaryType ?? '').toLowerCase();
  if (typeNorm === 'album' && !isComp) {
    score += 24;
  } else if (typeNorm === 'ep' && !isComp) {
    score += 12;
  } else if (isComp) {
    score += queryRequestsCompilation(qNorm) ? 20 : 6;
  } else if (typeNorm === 'single') {
    score += 2;
  }

  if (hasUnrequestedNoise(qNorm, song.trackName, song.artistName)) {
    score -= 40;
  }
  if (hasUnrequestedNoise(qNorm, song.collectionName, song.artistName)) {
    score -= 40;
  }

  // Slight tie-break favoring concise base titles (e.g. "After Hours" over "After Hours (Deluxe)")
  const collNorm = normalizeMatchText(song.collectionName);
  const baseCollNorm = stripEditionSuffix(collNorm) || collNorm;
  if (collNorm === baseCollNorm && !isComp && typeNorm === 'album') {
    score += 3;
  }

  // Keep song-match scores strictly below exact direct album-title matches (120–150)
  return { score: Math.max(0, Math.min(115, score)), analysis };
}

/**
 * Scores a candidate album against a raw user query using both title and artist,
 * handling punctuation, accents, alternate spacing, Indian composer initials,
 * conservative typos, and parent albums discovered via song-title lookup.
 */
export function scoreAlbumCandidate(
  query: string,
  candidate: Pick<
    MusicBrainzSearchResult,
    | 'title'
    | 'artistName'
    | 'primaryType'
    | 'releaseDate'
    | 'matchedBySong'
    | 'matchedBySongArtist'
  >,
): number {
  const qNorm = normalizeMatchText(query);
  if (!qNorm) return 0;

  const direct = scoreDirectAlbumMatch(query, candidate);
  if (!candidate.matchedBySong) {
    return direct.score;
  }

  const song = scoreSongMatchForAlbum(query, {
    trackName: candidate.matchedBySong,
    collectionName: candidate.title,
    artistName: candidate.artistName,
    trackArtistName: candidate.matchedBySongArtist,
    primaryType: candidate.primaryType,
    releaseDate: candidate.releaseDate,
  });

  // If the album title itself is genuinely relevant (e.g. "Starboy" for "Starboy The Weeknd"),
  // prefer the direct album score; otherwise use the song-to-album score.
  if (
    !hasUnrequestedNoise(qNorm, candidate.title, candidate.artistName) &&
    isAnalysisRelevant(direct.analysis, direct.score)
  ) {
    return Math.max(direct.score, song.score);
  }
  return song.score;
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
 * Validates whether a song track candidate genuinely matches a user query
 * (rejecting artist-only matches and unrequested karaoke/cover noise).
 */
export function isSongCandidateRelevant(
  query: string,
  song: {
    trackName: string;
    collectionName: string;
    artistName: string;
    trackArtistName?: string;
    primaryType?: string | null;
    releaseDate?: string | null;
  },
): boolean {
  const qNorm = normalizeMatchText(query);
  if (qNorm.length < 2) return false;
  if (!song.trackName.trim()) return false;

  if (hasUnrequestedNoise(qNorm, song.trackName, song.artistName)) return false;
  if (hasUnrequestedNoise(qNorm, song.collectionName, song.artistName)) return false;

  const { score, analysis } = scoreSongMatchForAlbum(query, song);
  // Require at least one distinct song-title hit when multi-token artist+song queries are used
  // so artist-only track hits like "Blinding Lights" for "Open Hearts The Weeknd" are rejected.
  if (analysis.qTokens.length >= 2 && analysis.titleHitCount === 0) {
    return false;
  }
  return isAnalysisRelevant(analysis, score);
}

/**
 * Determines whether an individual candidate genuinely matches a user query,
 * preventing artist-only hits (e.g. "Michael Jackson's Vision" for
 * "Dangerous Michael Jackson" or "Novacane" for "Blonde Frank Ocean") and
 * unrequested karaoke/cover noise from satisfying relevance checks.
 * Accepts conservative typo matches and validated song-to-album recoveries.
 */
export function isCandidateRelevant(
  query: string,
  candidate: Pick<
    MusicBrainzSearchResult,
    | 'title'
    | 'artistName'
    | 'primaryType'
    | 'releaseDate'
    | 'matchedBySong'
    | 'matchedBySongArtist'
  >,
): boolean {
  const qNorm = normalizeMatchText(query);
  if (qNorm.length < 2) return false;

  if (hasUnrequestedNoise(qNorm, candidate.title, candidate.artistName)) {
    return false;
  }

  const direct = scoreDirectAlbumMatch(query, candidate);
  if (isAnalysisRelevant(direct.analysis, direct.score)) {
    return true;
  }

  if (candidate.matchedBySong) {
    return isSongCandidateRelevant(query, {
      trackName: candidate.matchedBySong,
      collectionName: candidate.title,
      artistName: candidate.artistName,
      trackArtistName: candidate.matchedBySongArtist,
      primaryType: candidate.primaryType,
      releaseDate: candidate.releaseDate,
    });
  }

  return false;
}

/**
 * Checks whether a provider returned at least one genuinely relevant result so
 * irrelevant or artist-only hits trigger recovery/fallback cleanly.
 */
export function hasRelevantResult(query: string, results: MusicBrainzSearchResult[]): boolean {
  if (results.length === 0) return false;
  const qNorm = normalizeMatchText(query);
  if (qNorm.length < 2) return false;
  return results.some((r) => isCandidateRelevant(query, r));
}

/**
 * Stricter relevance check used to decide whether an album search already found
 * a genuine full-length album (not merely singles, EPs, unrequested compilations,
 * karaoke covers, or artist-only matches).
 */
export function hasRelevantFullAlbumResult(
  query: string,
  results: MusicBrainzSearchResult[],
): boolean {
  if (results.length === 0) return false;
  const qNorm = normalizeMatchText(query);
  if (qNorm.length < 2) return false;
  const allowComp = queryRequestsCompilation(qNorm);
  return results.some((r) => {
    const typeNorm = (r.primaryType ?? '').toLowerCase();
    const isComp = isCompilationAlbum(r.title, r.artistName, r.primaryType);
    if (typeNorm !== 'album' && !(allowComp && isComp)) return false;
    if (isComp && !allowComp) return false;
    return isCandidateRelevant(query, r);
  });
}
