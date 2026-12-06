import type { Track } from '../../core/types';
import { isPreviewEnabled } from './enabled';
import { itunesSource } from './itunes';
import type { PreviewSource } from './source';

/**
 * 미리듣기 주소 캐시 (docs/HOVER_PREVIEW.md 4.3절).
 * 메모리 Map + 별도 localStorage 키. 세션(eloState)·Life Hub 동기화 문서에는 절대 넣지 않는다.
 */
export const PREVIEW_CACHE_KEY = 'elo:preview-cache.v1';
const DAY_MS = 24 * 60 * 60 * 1000;
/** 찾은 주소는 30일, 못 찾음(null)은 7일 */
export const FOUND_TTL_MS = 30 * DAY_MS;
export const MISSING_TTL_MS = 7 * DAY_MS;
export const MAX_ENTRIES = 500;

interface Entry { url: string | null; at: number }

export interface PreviewCache {
  /** 유효한 항목이면 주소(또는 null = 못 찾음), 없거나 만료되면 undefined */
  get(trackId: string): string | null | undefined;
  set(trackId: string, url: string | null): void;
  remove(trackId: string): void;
}

function defaultStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

export function createPreviewCache({
  storage = defaultStorage,
  now = Date.now,
}: { storage?: () => Storage | null; now?: () => number } = {}): PreviewCache {
  let map: Map<string, Entry> | null = null;
  /** 저장에 한 번 실패하면(용량 초과 등) 그 뒤로는 메모리만 쓴다 */
  let memoryOnly = false;

  const load = (): Map<string, Entry> => {
    if (map) return map;
    map = new Map();
    try {
      const raw = storage()?.getItem(PREVIEW_CACHE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object') {
        for (const [id, v] of Object.entries(parsed as Record<string, Partial<Entry>>)) {
          if (v && typeof v.at === 'number' && (typeof v.url === 'string' || v.url === null)) map.set(id, { url: v.url, at: v.at });
        }
      }
    } catch { /* 깨진 값은 버린다 */ }
    return map;
  };

  const save = () => {
    if (memoryOnly || !map) return;
    const s = storage();
    if (!s) return;
    try {
      s.setItem(PREVIEW_CACHE_KEY, JSON.stringify(Object.fromEntries(map)));
    } catch {
      memoryOnly = true;
    }
  };

  const expired = (e: Entry) => now() - e.at > (e.url === null ? MISSING_TTL_MS : FOUND_TTL_MS);

  return {
    get(trackId) {
      const e = load().get(trackId);
      if (!e || expired(e)) return undefined;
      return e.url;
    },
    set(trackId, url) {
      const m = load();
      m.delete(trackId);
      m.set(trackId, { url, at: now() });
      if (m.size > MAX_ENTRIES) {
        const oldest = [...m.entries()].sort((x, y) => x[1].at - y[1].at).slice(0, m.size - MAX_ENTRIES);
        for (const [id] of oldest) m.delete(id);
      }
      save();
    },
    remove(trackId) {
      if (load().delete(trackId)) save();
    },
  };
}

export interface PreviewResolver {
  /** 캐시 → 없으면 출처에 조회. 설정이 꺼져 있으면 요청 없이 null */
  resolve(track: Track, signal?: AbortSignal): Promise<string | null>;
  /** 캐시에 있는 값만 바로 (없으면 undefined). 사용자 동작 안에서 바로 재생하려고 쓴다 */
  peek(trackId: string): string | null | undefined;
  /** 재생이 오류로 실패한 곡의 캐시 항목을 지운다 */
  invalidate(trackId: string): void;
}

export function createCachedSource(
  source: PreviewSource,
  cache: PreviewCache,
  isEnabled: () => boolean = isPreviewEnabled,
): PreviewResolver {
  const inflight = new Map<string, Promise<string | null>>();
  return {
    resolve(track, signal) {
      if (!isEnabled()) return Promise.resolve(null);
      const hit = cache.get(track.id);
      if (hit !== undefined) return Promise.resolve(hit);
      const running = inflight.get(track.id);
      if (running) return running;
      const job = source.resolve(track, signal).then(
        url => {
          cache.set(track.id, url);
          return url;
        },
        (e: unknown) => {
          // 취소는 그대로 알리고, 네트워크 실패는 "없음"으로 보되 기억하지 않는다 (다음에 다시 조회)
          if (e instanceof DOMException && e.name === 'AbortError') throw e;
          return null;
        },
      ).finally(() => { if (inflight.get(track.id) === job) inflight.delete(track.id); });
      inflight.set(track.id, job);
      // 취소된 요청에 다른 호출이 얹히지 않게 (쌍이 바뀌어도 같은 곡이 남는 경우)
      signal?.addEventListener('abort', () => { if (inflight.get(track.id) === job) inflight.delete(track.id); }, { once: true });
      return job;
    },
    peek(trackId) {
      return isEnabled() ? cache.get(trackId) : undefined;
    },
    invalidate(trackId) {
      cache.remove(trackId);
    },
  };
}

export const previewCache = createPreviewCache();
export const previewResolver = createCachedSource(itunesSource, previewCache);
