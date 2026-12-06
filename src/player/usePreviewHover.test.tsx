import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '../core/types';
import { PreviewBadge } from '../phases/sort/CompareCard';
import type { StartResult } from './previewAudio';
import { HOVER_DELAY_MS, createPreviewHover, type PreviewHoverDeps, type PreviewState } from './usePreviewHover';

const track: Track = {
  id: 't1', name: 'Song', artists: ['Artist'], album: '', image: '', uri: 'spotify:track:t1',
  addedAt: null, tier: 1, rating: 1500, comparisons: 0, isNew: false,
};

/** 결과를 테스트가 나중에 정하는 Promise */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}

function setup({ enabled = true, cached }: { enabled?: boolean; cached?: string | null } = {}) {
  const listeners = { stop: new Set<() => void>(), ended: new Set<() => void>(), error: new Set<() => void>() };
  const on = (set: Set<() => void>) => (fn: () => void) => { set.add(fn); return () => { set.delete(fn); }; };
  let startResult: StartResult = 'playing';
  const audio = {
    start: vi.fn<(url: string) => Promise<StartResult>>(async () => startResult),
    stop: vi.fn(() => { listeners.stop.forEach(fn => fn()); }),
    onStop: on(listeners.stop),
    onEnded: on(listeners.ended),
    onError: on(listeners.error),
  };
  let lookup = deferred<string | null>();
  const resolver = {
    resolve: vi.fn(() => lookup.promise),
    peek: vi.fn<(id: string) => string | null | undefined>(() => cached),
    invalidate: vi.fn(() => { cached = undefined; }),
  };
  // PlayerProvider가 감싼 pause처럼 미리듣기 정지(알림)도 일으킨다
  const pausePlayer = vi.fn(() => audio.stop());
  const states: PreviewState[] = [];
  const deps: PreviewHoverDeps = {
    track, isEnabled: () => enabled, resolver, audio, pausePlayer, onChange: s => states.push(s),
  };
  const hover = createPreviewHover(deps);
  return {
    hover, audio, resolver, pausePlayer, states, listeners,
    /** 조회 결과를 돌려준다 */
    answer: async (url: string | null) => {
      lookup.resolve(url);
      await vi.runAllTimersAsync();
      lookup = deferred();
    },
    setStartResult: (r: StartResult) => { startResult = r; },
    /** 다른 카드나 Spotify가 미리듣기 정지를 요청 */
    externalStop: () => listeners.stop.forEach(fn => fn()),
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('마우스 호버', () => {
  it('0.3초 머물면 Spotify를 먼저 멈추고 조회해 재생한다', async () => {
    const t = setup();
    t.hover.pointerEnter('mouse');
    expect(t.hover.state).toBe('loading');
    vi.advanceTimersByTime(HOVER_DELAY_MS - 1);
    expect(t.resolver.resolve).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(t.pausePlayer).toHaveBeenCalledTimes(1);
    expect(t.hover.state).toBe('loading'); // 자기 pause가 일으킨 정지 알림에 취소되지 않는다
    await t.answer('https://a/1.m4a');
    expect(t.audio.start).toHaveBeenCalledWith('https://a/1.m4a');
    expect(t.hover.state).toBe('playing');
    expect(t.pausePlayer.mock.invocationCallOrder[0]).toBeLessThan(t.audio.start.mock.invocationCallOrder[0]);
  });

  it('0.3초 전에 나가면 재생하지 않는다 (조회도 하지 않는다)', async () => {
    const t = setup();
    t.hover.pointerEnter('mouse');
    vi.advanceTimersByTime(HOVER_DELAY_MS - 50);
    t.hover.pointerLeave('mouse');
    expect(t.hover.state).toBe('idle');
    await vi.runAllTimersAsync();
    expect(t.resolver.resolve).not.toHaveBeenCalled();
    expect(t.pausePlayer).not.toHaveBeenCalled();
    expect(t.audio.start).not.toHaveBeenCalled();
    expect(t.audio.stop).not.toHaveBeenCalled(); // 다른 카드의 소리를 건드리지 않는다
  });

  it('로딩 중에 나가면 재생을 시작하지 않는다', async () => {
    const t = setup();
    t.hover.pointerEnter('mouse');
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    expect(t.resolver.resolve).toHaveBeenCalledTimes(1);
    t.hover.pointerLeave('mouse');
    await t.answer('https://a/1.m4a');
    expect(t.audio.start).not.toHaveBeenCalled();
    expect(t.hover.state).toBe('idle');
  });

  it('재생 중에 나가면 페이드 정지 (immediate 없이)', async () => {
    const t = setup();
    t.hover.pointerEnter('mouse');
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    await t.answer('u');
    t.audio.stop.mockClear();
    t.hover.pointerLeave('mouse');
    expect(t.audio.stop).toHaveBeenCalledTimes(1);
    expect(t.audio.stop).toHaveBeenCalledWith();
    expect(t.hover.state).toBe('idle');
  });

  it('URL이 null이면 none', async () => {
    const t = setup();
    t.hover.pointerEnter('mouse');
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    await t.answer(null);
    expect(t.hover.state).toBe('none');
    expect(t.audio.start).not.toHaveBeenCalled();
    t.hover.pointerLeave('mouse');
    expect(t.hover.state).toBe('idle');
  });

  it('NotAllowedError(blocked)면 blocked', async () => {
    const t = setup();
    t.setStartResult('blocked');
    t.hover.pointerEnter('mouse');
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    await t.answer('u');
    expect(t.hover.state).toBe('blocked');
  });

  it('캐시에 있으면 조회 없이 바로 재생하고, 클립이 끝나면 idle', async () => {
    const t = setup({ cached: 'https://a/c.m4a' });
    t.hover.pointerEnter('mouse');
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    expect(t.audio.start).toHaveBeenCalledWith('https://a/c.m4a'); // 같은 동작 안에서 동기로
    await vi.runAllTimersAsync();
    expect(t.resolver.resolve).not.toHaveBeenCalled();
    expect(t.hover.state).toBe('playing');
    t.listeners.ended.forEach(fn => fn());
    expect(t.hover.state).toBe('idle');
  });

  it('터치 포인터의 enter/leave는 무시한다 (탭 끝에 pointerleave가 온다)', () => {
    const t = setup();
    t.hover.pointerEnter('touch');
    vi.advanceTimersByTime(HOVER_DELAY_MS * 2);
    expect(t.hover.state).toBe('idle');
    expect(t.resolver.resolve).not.toHaveBeenCalled();
  });
});

describe('터치·키보드', () => {
  it('터치 탭으로 켜고(지연 없이) 다시 탭하면 끈다', async () => {
    const t = setup();
    t.hover.pointerDown('touch');
    t.hover.click({ detail: 1, pointerType: 'touch' });
    expect(t.pausePlayer).toHaveBeenCalledTimes(1);
    expect(t.resolver.resolve).toHaveBeenCalledTimes(1);
    await t.answer('u');
    expect(t.hover.state).toBe('playing');
    t.hover.pointerLeave('touch');
    expect(t.hover.state).toBe('playing');

    t.audio.stop.mockClear();
    t.hover.click({ detail: 1, pointerType: 'touch' });
    expect(t.hover.state).toBe('idle');
    expect(t.audio.stop).toHaveBeenCalledTimes(1);
  });

  it('pointerType이 click에 없으면 마지막 pointerdown으로 판단한다 (펜)', () => {
    const t = setup();
    t.hover.pointerDown('pen');
    t.hover.click({ detail: 1 });
    expect(t.hover.state).toBe('loading');
  });

  it('키보드로 누른 클릭(detail 0)은 동작한다', () => {
    const t = setup();
    t.hover.click({ detail: 0, pointerType: '' });
    expect(t.hover.state).toBe('loading');
    expect(t.resolver.resolve).toHaveBeenCalledTimes(1);
  });

  it('마우스 클릭은 아무 일도 하지 않는다', async () => {
    const t = setup();
    t.hover.pointerDown('mouse');
    t.hover.click({ detail: 1, pointerType: 'mouse' });
    t.hover.click({ detail: 2 });
    await vi.runAllTimersAsync();
    expect(t.hover.state).toBe('idle');
    expect(t.pausePlayer).not.toHaveBeenCalled();
    expect(t.resolver.resolve).not.toHaveBeenCalled();
    expect(t.states).toEqual([]);
  });
});

describe('다른 소리와의 조율', () => {
  it('바깥에서 정지가 오면(다른 카드·Spotify 시작) 로딩 중이던 재생을 포기한다', async () => {
    const t = setup();
    t.hover.pointerEnter('mouse');
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    t.externalStop();
    expect(t.hover.state).toBe('idle');
    await t.answer('u');
    expect(t.audio.start).not.toHaveBeenCalled();
  });

  it('0.3초 대기 중에 바깥 정지가 오면 대기도 취소한다', async () => {
    const t = setup();
    t.hover.pointerEnter('mouse');
    t.externalStop();
    await vi.runAllTimersAsync();
    expect(t.resolver.resolve).not.toHaveBeenCalled();
    expect(t.hover.state).toBe('idle');
  });

  it('재생 오류면 캐시를 지우고 한 번만 다시 조회, 또 실패하면 none', async () => {
    const t = setup();
    t.hover.pointerEnter('mouse');
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    await t.answer('stale');
    expect(t.hover.state).toBe('playing');

    t.listeners.error.forEach(fn => fn());
    expect(t.resolver.invalidate).toHaveBeenCalledWith('t1');
    expect(t.resolver.resolve).toHaveBeenCalledTimes(2);
    t.setStartResult('error');
    await t.answer('also-bad');
    expect(t.audio.start).toHaveBeenLastCalledWith('also-bad');
    expect(t.resolver.resolve).toHaveBeenCalledTimes(2);
    expect(t.hover.state).toBe('none');
  });

  it('unmount(dispose) 때 자기 소리만 페이드 정지하고 대기 중인 조회를 취소한다', async () => {
    const t = setup();
    t.hover.pointerEnter('mouse');
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    await t.answer('u');
    t.audio.stop.mockClear();
    t.hover.dispose();
    expect(t.audio.stop).toHaveBeenCalledWith();
    expect(t.listeners.stop.size + t.listeners.ended.size + t.listeners.error.size).toBe(0);

    const idle = setup();
    idle.hover.dispose();
    expect(idle.audio.stop).not.toHaveBeenCalled();
  });
});

describe('설정 꺼짐', () => {
  it('호버·탭·키보드·미리 조회 모두 아무것도 하지 않는다 (조회 0회)', async () => {
    const t = setup({ enabled: false });
    t.hover.pointerEnter('mouse');
    t.hover.click({ detail: 1, pointerType: 'touch' });
    t.hover.click({ detail: 0 });
    t.hover.prefetch();
    await vi.runAllTimersAsync();
    expect(t.resolver.resolve).not.toHaveBeenCalled();
    expect(t.resolver.peek).not.toHaveBeenCalled();
    expect(t.pausePlayer).not.toHaveBeenCalled();
    expect(t.audio.start).not.toHaveBeenCalled();
    expect(t.hover.state).toBe('idle');
  });

  it('켜져 있으면 미리 조회는 캐시에 없을 때만 한다', () => {
    expect((() => { const t = setup(); t.hover.prefetch(); return t.resolver.resolve.mock.calls.length; })()).toBe(1);
    expect((() => { const t = setup({ cached: 'u' }); t.hover.prefetch(); return t.resolver.resolve.mock.calls.length; })()).toBe(0);
  });
});

describe('배지 문구 (3.4절)', () => {
  const badge = (state: PreviewState, coarse = false) => renderToStaticMarkup(<PreviewBadge state={state} coarse={coarse} />);
  const text = (html: string) => html.replace(/<[^>]+>/g, '');

  it('상태별 문구', () => {
    expect(text(badge('idle'))).toBe('미리듣기');
    expect(badge('idle')).toContain('group-hover:opacity-100');
    expect(text(badge('idle', true))).toBe(''); // 터치: 작은 ▶만
    expect(badge('idle', true)).not.toContain('opacity-0');
    expect(badge('loading')).toContain('animate-spin');
    expect(text(badge('playing'))).toBe('Apple 미리듣기');
    expect(badge('playing')).toContain('eq-bar');
    expect(text(badge('none'))).toBe('미리듣기 없음');
    expect(text(badge('blocked'))).toBe('화면을 한 번 누르면 미리듣기가 켜져요');
  });
});
