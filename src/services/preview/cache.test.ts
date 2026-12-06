import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '../../core/types';
import {
  FOUND_TTL_MS, MAX_ENTRIES, MISSING_TTL_MS, PREVIEW_CACHE_KEY, createCachedSource, createPreviewCache,
} from './cache';
import { isPreviewEnabled, setPreviewEnabled } from './enabled';
import { itunesSource } from './itunes';
import type { PreviewSource } from './source';

/** localStorage 흉내. failWrites면 setItem이 용량 초과처럼 던진다 */
function fakeStorage({ failWrites = false } = {}) {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: vi.fn((k: string, v: string) => {
      if (failWrites) throw new DOMException('quota', 'QuotaExceededError');
      data.set(k, v);
    }),
    removeItem: (k: string) => { data.delete(k); },
    clear: () => data.clear(),
    key: () => null,
    get length() { return data.size; },
  };
  return { storage: storage as unknown as Storage, data, setItem: storage.setItem };
}

const track = (id: string): Track => ({
  id, name: `Song ${id}`, artists: ['Artist'], album: '', image: '', uri: `spotify:track:${id}`,
  addedAt: null, tier: 1, rating: 1500, comparisons: 0, isNew: false,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('preview cache: 만료', () => {
  it('찾은 주소는 30일, 못 찾음(null)은 7일 유효', () => {
    let t = 1_000_000;
    const { storage } = fakeStorage();
    const cache = createPreviewCache({ storage: () => storage, now: () => t });
    cache.set('found', 'https://a/1.m4a');
    cache.set('missing', null);

    t += MISSING_TTL_MS;
    expect(cache.get('found')).toBe('https://a/1.m4a');
    expect(cache.get('missing')).toBeNull();
    t += 1;
    expect(cache.get('missing')).toBeUndefined(); // 만료 → 다시 조회

    t = 1_000_000 + FOUND_TTL_MS;
    expect(cache.get('found')).toBe('https://a/1.m4a');
    t += 1;
    expect(cache.get('found')).toBeUndefined();
  });

  it('별도 키(elo:preview-cache.v1)에 저장되고 새 인스턴스가 다시 읽는다', () => {
    const { storage, data } = fakeStorage();
    createPreviewCache({ storage: () => storage, now: () => 5 }).set('x', 'https://a/x.m4a');
    expect([...data.keys()]).toEqual([PREVIEW_CACHE_KEY]);
    expect(JSON.parse(data.get(PREVIEW_CACHE_KEY)!)).toEqual({ x: { url: 'https://a/x.m4a', at: 5 } });
    expect(createPreviewCache({ storage: () => storage, now: () => 6 }).get('x')).toBe('https://a/x.m4a');
  });
});

describe('preview cache: 500개 상한', () => {
  it('넘으면 at이 오래된 것부터 지운다', () => {
    let t = 0;
    const { storage, data } = fakeStorage();
    const cache = createPreviewCache({ storage: () => storage, now: () => t });
    for (let i = 0; i < MAX_ENTRIES + 3; i++) {
      t = i;
      cache.set(`id${i}`, `u${i}`);
    }
    expect(cache.get('id0')).toBeUndefined();
    expect(cache.get('id2')).toBeUndefined();
    expect(cache.get('id3')).toBe('u3');
    expect(cache.get(`id${MAX_ENTRIES + 2}`)).toBe(`u${MAX_ENTRIES + 2}`);
    expect(Object.keys(JSON.parse(data.get(PREVIEW_CACHE_KEY)!))).toHaveLength(MAX_ENTRIES);
  });
});

describe('preview cache: 저장 실패', () => {
  it('용량 초과면 메모리만 쓰고, 이후로는 저장을 시도하지 않는다', () => {
    const { storage, setItem } = fakeStorage({ failWrites: true });
    const cache = createPreviewCache({ storage: () => storage, now: () => 1 });
    expect(() => cache.set('a', 'u1')).not.toThrow();
    expect(cache.get('a')).toBe('u1');
    cache.set('b', null);
    expect(cache.get('b')).toBeNull();
    expect(setItem).toHaveBeenCalledTimes(1);
  });

  it('localStorage가 없어도 동작한다', () => {
    const cache = createPreviewCache({ storage: () => null });
    cache.set('a', 'u');
    expect(cache.get('a')).toBe('u');
  });
});

describe('cached source', () => {
  const memoryCache = () => createPreviewCache({ storage: () => null });

  it('캐시에 없을 때만 출처에 묻고, 같은 곡 동시 요청은 하나로 합친다', async () => {
    const resolve = vi.fn<PreviewSource['resolve']>(async () => 'https://a/1.m4a');
    const src = createCachedSource({ resolve }, memoryCache(), () => true);
    const [x, y] = await Promise.all([src.resolve(track('1')), src.resolve(track('1'))]);
    expect([x, y]).toEqual(['https://a/1.m4a', 'https://a/1.m4a']);
    expect(await src.resolve(track('1'))).toBe('https://a/1.m4a');
    expect(src.peek('1')).toBe('https://a/1.m4a');
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('네트워크 실패는 null로 돌려주되 기억하지 않는다', async () => {
    const resolve = vi.fn<PreviewSource['resolve']>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce('https://a/2.m4a');
    const src = createCachedSource({ resolve }, memoryCache(), () => true);
    expect(await src.resolve(track('2'))).toBeNull();
    expect(src.peek('2')).toBeUndefined();
    expect(await src.resolve(track('2'))).toBe('https://a/2.m4a');
  });

  it('invalidate하면 다시 조회한다', async () => {
    const resolve = vi.fn<PreviewSource['resolve']>(async () => 'u');
    const src = createCachedSource({ resolve }, memoryCache(), () => true);
    await src.resolve(track('3'));
    src.invalidate('3');
    await src.resolve(track('3'));
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('설정이 꺼져 있으면 iTunes 요청이 한 건도 나가지 않는다', async () => {
    const { storage } = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ results: [] })));
    vi.stubGlobal('fetch', fetchSpy);
    setPreviewEnabled(false);
    expect(isPreviewEnabled()).toBe(false);

    // 실제 iTunes 출처 + 실제 설정 읽기
    const src = createCachedSource(itunesSource, createPreviewCache({ storage: () => storage }));
    expect(await src.resolve(track('4'))).toBeNull();
    expect(src.peek('4')).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('켜져 있으면 실제로 iTunes에 묻는다 (대조군)', async () => {
    const { storage } = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    const fetchSpy = vi.fn<(url: string) => Promise<Response>>(async () => new Response(JSON.stringify({ results: [] })));
    vi.stubGlobal('fetch', fetchSpy);
    setPreviewEnabled(true);
    vi.useFakeTimers();

    const src = createCachedSource(itunesSource, createPreviewCache({ storage: () => storage }));
    const result = src.resolve(track('5'));
    await vi.runAllTimersAsync();
    expect(await result).toBeNull(); // KR·US 둘 다 결과 없음
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[0][0])).toContain('country=KR');
    expect(String(fetchSpy.mock.calls[1][0])).toContain('country=US');
  });
});
