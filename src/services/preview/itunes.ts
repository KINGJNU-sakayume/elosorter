import type { Track } from '../../core/types';
import type { PreviewSource } from './source';

/**
 * Apple iTunes Search API로 30초 미리듣기 주소를 찾는다 (키 없음).
 * docs/HOVER_PREVIEW.md 4.1~4.2절.
 */

const ENDPOINT = 'https://itunes.apple.com/search';
/** 분당 약 20회 제한 대비: 요청과 요청 사이 최소 간격 */
export const ITUNES_MIN_INTERVAL_MS = 3500;
const COUNTRIES = ['KR', 'US'] as const;
/** 길이가 이만큼 넘게 다르면 다른 녹음으로 본다 */
const DURATION_TOLERANCE_MS = 5000;
const JSONP_TIMEOUT_MS = 10_000;

export interface ItunesResult {
  kind?: string;
  trackName?: string;
  artistName?: string;
  trackTimeMillis?: number;
  previewUrl?: string;
}

/** 비교용 문자열: NFKC → 소문자 → (...)·[...] 안 내용 제거 → 문장부호·공백 제거 */
export function normalize(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .replace(/[\p{P}\s]/gu, '');
}

/**
 * 검색 결과 중 이 곡과 맞는 미리듣기 주소. 제목이 같고, 아티스트가 서로 포함 관계이고,
 * 길이를 둘 다 알면 5초 이내로 같아야 한다. 여러 개면 길이 차이가 가장 작은 것.
 */
export function matchResult(track: Track, results: readonly ItunesResult[]): string | null {
  const title = normalize(track.name);
  const artist = normalize(track.artists[0] ?? '');
  let best: { url: string; diff: number } | null = null;
  for (const r of results) {
    if (r.kind !== 'song' || !r.previewUrl) continue;
    if (normalize(r.trackName ?? '') !== title) continue;
    const candidate = normalize(r.artistName ?? '');
    if (!artist || !candidate || !(candidate.includes(artist) || artist.includes(candidate))) continue;
    const known = track.durationMs != null && r.trackTimeMillis != null;
    const diff = known ? Math.abs(track.durationMs! - r.trackTimeMillis!) : Infinity;
    if (known && diff > DURATION_TOLERANCE_MS) continue;
    // 길이를 모르는 후보는 먼저 나온 것을 유지한다
    if (!best || diff < best.diff) best = { url: r.previewUrl, diff };
  }
  return best?.url ?? null;
}

// ── 요청 줄: 한 번에 하나, 최소 간격을 두고 ─────────────────────────────

let tail: Promise<unknown> = Promise.resolve();
let lastAt = -Infinity;

function abortError(): Error {
  return new DOMException('미리듣기 조회 취소', 'AbortError');
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** 줄 맨 뒤에 요청을 세운다. 차례가 오기 전에 signal이 취소되면 보내지 않고 AbortError */
function enqueue<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const job = tail.then(async () => {
    if (signal?.aborted) throw abortError();
    const wait = lastAt + ITUNES_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    if (signal?.aborted) throw abortError();
    lastAt = Date.now();
    return run();
  });
  tail = job.catch(() => {});
  return job;
}

// ── 전송: fetch, CORS로 막히면 JSONP ─────────────────────────────────

let useJsonp = false;
let warned = false;
let jsonpSeq = 0;

function jsonp(url: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const name = `__eloItunes${++jsonpSeq}`;
    const w = window as unknown as Record<string, unknown>;
    const script = document.createElement('script');
    const cleanup = () => {
      clearTimeout(timer);
      delete w[name];
      script.remove();
    };
    const timer = setTimeout(() => { cleanup(); reject(new Error('JSONP 시간 초과')); }, JSONP_TIMEOUT_MS);
    w[name] = (data: unknown) => { cleanup(); resolve(data); };
    script.onerror = () => { cleanup(); reject(new Error('JSONP 요청 실패')); };
    script.src = `${url}&callback=${name}`;
    document.head.appendChild(script);
  });
}

async function request(url: string): Promise<unknown> {
  if (!useJsonp) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`iTunes 응답 ${res.status}`);
      return await res.json();
    } catch (e) {
      // CORS 차단은 TypeError로 온다 → 이후로는 JSONP만 쓴다
      if (!(e instanceof TypeError) || typeof document === 'undefined') throw e;
      useJsonp = true;
    }
  }
  return jsonp(url);
}

function searchUrl(track: Track, country: string): string {
  const term = `${track.name} ${track.artists[0] ?? ''}`.trim();
  const params = new URLSearchParams({ term, media: 'music', entity: 'song', limit: '10', country });
  return `${ENDPOINT}?${params}`;
}

/** KR에서 찾고, 맞는 곡이 없으면 US에서 한 번 더 (곡당 최대 2회) */
async function resolve(track: Track, signal?: AbortSignal): Promise<string | null> {
  for (const country of COUNTRIES) {
    let data: unknown;
    try {
      data = await enqueue(() => request(searchUrl(track, country)), signal);
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') throw e;
      if (!warned) {
        warned = true;
        console.warn('[preview] iTunes 조회 실패', e);
      }
      throw e;
    }
    const results = (data as { results?: ItunesResult[] } | null)?.results ?? [];
    const url = matchResult(track, results);
    if (url) return url;
  }
  return null;
}

export const itunesSource: PreviewSource = { resolve };
