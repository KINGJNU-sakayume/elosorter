import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FADE_IN_MS, FADE_OUT_MS, PREVIEW_VOLUME, createPreviewAudio, type AudioLike } from './previewAudio';

/** HTMLAudioElement 흉내: play()의 결과를 테스트가 정한다 */
class FakeAudio implements AudioLike {
  src = '';
  volume = 1;
  paused = true;
  playResult: () => Promise<void> = () => Promise.resolve();
  readonly listeners: Record<string, (() => void)[]> = {};
  play = vi.fn(() => {
    this.paused = false;
    return this.playResult();
  });
  pause = vi.fn(() => { this.paused = true; });
  addEventListener(type: string, listener: () => void) {
    (this.listeners[type] ??= []).push(listener);
  }
  emit(type: 'ended' | 'error') {
    this.listeners[type]?.forEach(fn => fn());
  }
}

let el: FakeAudio;
const make = () => createPreviewAudio({ createAudio: () => (el = new FakeAudio()), now: () => Date.now() });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('previewAudio: 페이드', () => {
  it('볼륨 0에서 0.12초 동안 PREVIEW_VOLUME까지 페이드인', async () => {
    const a = make();
    expect(await a.start('https://a/1.m4a')).toBe('playing');
    expect(el.src).toBe('https://a/1.m4a');
    expect(el.volume).toBeLessThan(0.1);
    vi.advanceTimersByTime(FADE_IN_MS / 2);
    expect(el.volume).toBeGreaterThan(0.1);
    expect(el.volume).toBeLessThan(PREVIEW_VOLUME);
    vi.advanceTimersByTime(FADE_IN_MS);
    expect(el.volume).toBeCloseTo(PREVIEW_VOLUME);
  });

  it('stop(): 0.15초 페이드아웃 뒤 pause하고 볼륨을 되돌린다', async () => {
    const a = make();
    await a.start('u');
    vi.advanceTimersByTime(FADE_IN_MS + 50);
    a.stop();
    expect(el.pause).not.toHaveBeenCalled();
    vi.advanceTimersByTime(FADE_OUT_MS / 2);
    expect(el.volume).toBeLessThan(PREVIEW_VOLUME);
    expect(el.pause).not.toHaveBeenCalled();
    vi.advanceTimersByTime(FADE_OUT_MS);
    expect(el.pause).toHaveBeenCalledTimes(1);
    expect(el.volume).toBe(PREVIEW_VOLUME);
  });

  it('재생 중이 아니면 stop()은 소리를 건드리지 않는다', async () => {
    const a = make();
    await a.start('u');
    a.stop({ immediate: true });
    el.pause.mockClear();
    a.stop();
    a.stop({ immediate: true });
    vi.advanceTimersByTime(1000);
    expect(el.pause).not.toHaveBeenCalled();
  });
});

describe('previewAudio: 즉시 정지', () => {
  it('immediate: true면 타이머를 진행시키지 않아도 pause()가 불린다', async () => {
    const a = make();
    await a.start('u');
    a.stop({ immediate: true });
    expect(el.pause).toHaveBeenCalledTimes(1);
    expect(el.paused).toBe(true);
    expect(el.volume).toBe(PREVIEW_VOLUME);
  });

  it('페이드아웃 도중 immediate가 오면 페이드를 취소하고 바로 멈춘다', async () => {
    const a = make();
    await a.start('u');
    vi.advanceTimersByTime(FADE_IN_MS + 50);
    a.stop();
    vi.advanceTimersByTime(FADE_OUT_MS / 3);
    expect(el.pause).not.toHaveBeenCalled();
    a.stop({ immediate: true });
    expect(el.pause).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(FADE_OUT_MS);
    expect(el.pause).toHaveBeenCalledTimes(1); // 남은 페이드가 다시 멈추지 않는다
    expect(el.volume).toBe(PREVIEW_VOLUME);
  });
});

describe('previewAudio: 다시 시작', () => {
  it('정지 직후 다시 start하면 페이드아웃을 취소하고 새 소리가 끝까지 재생된다', async () => {
    const a = make();
    await a.start('u1');
    vi.advanceTimersByTime(FADE_IN_MS + 50);
    a.stop();
    vi.advanceTimersByTime(FADE_OUT_MS / 3);
    await a.start('u2');
    vi.advanceTimersByTime(FADE_OUT_MS * 2);
    expect(el.src).toBe('u2');
    expect(el.paused).toBe(false);
    expect(el.volume).toBeCloseTo(PREVIEW_VOLUME);
  });

  it('재생 중에 다른 곡을 start하면 이전 소리를 즉시 끊는다', async () => {
    const a = make();
    await a.start('u1');
    vi.advanceTimersByTime(FADE_IN_MS + 50);
    const pending = a.start('u2');
    expect(el.pause).toHaveBeenCalledTimes(1); // 페이드 없이 바로
    expect(el.volume).toBe(0);
    expect(el.src).toBe('u2');
    expect(await pending).toBe('playing');
  });
});

describe('previewAudio: 결과와 알림', () => {
  it('NotAllowedError → blocked, 다른 오류 → error', async () => {
    const a = make();
    await a.start('warmup');
    el.playResult = () => Promise.reject(new DOMException('no gesture', 'NotAllowedError'));
    expect(await a.start('u')).toBe('blocked');
    expect(el.paused).toBe(true);
    el.playResult = () => Promise.reject(new DOMException('bad', 'NotSupportedError'));
    expect(await a.start('u')).toBe('error');
  });

  it('onStop은 정지 요청마다, onEnded·onError는 재생 중일 때만 알린다', async () => {
    const a = make();
    const stopped = vi.fn();
    const ended = vi.fn();
    const errored = vi.fn();
    a.onStop(stopped);
    a.onEnded(ended);
    a.onError(errored);

    a.stop();
    expect(stopped).toHaveBeenCalledTimes(1);

    await a.start('u');
    el.emit('ended');
    expect(ended).toHaveBeenCalledTimes(1);
    el.emit('ended');
    expect(ended).toHaveBeenCalledTimes(1);

    await a.start('u');
    el.emit('error');
    expect(errored).toHaveBeenCalledTimes(1);
    expect(el.paused).toBe(true);
  });
});
