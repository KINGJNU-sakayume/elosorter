/**
 * 미리듣기 오디오: 앱 전체에 HTMLAudioElement 하나 (docs/HOVER_PREVIEW.md 5절).
 *
 * 정지는 두 종류다.
 * - stopPreview(): 0.15초 페이드아웃 후 정지. 마우스가 아트를 떠날 때·카드 unmount 때만 쓴다.
 * - stopPreview({ immediate: true }): 페이드 없이 바로 정지. Spotify 소리가 시작되는 모든 경로와
 *   선택·건너뛰기·되돌리기(감싼 pause)가 쓴다. 페이드아웃 도중에 오면 페이드를 취소하고 바로 멈춘다.
 */

export const PREVIEW_VOLUME = 0.8;
export const FADE_IN_MS = 120;
export const FADE_OUT_MS = 150;
const STEP_MS = 16;

/** 테스트에서 가짜로 바꿔 끼울 수 있게 필요한 부분만 */
export interface AudioLike {
  src: string;
  volume: number;
  play(): Promise<void>;
  pause(): void;
  addEventListener(type: 'ended' | 'error', listener: () => void): void;
}

export type StartResult = 'playing' | 'blocked' | 'error';
export interface StopOptions { immediate?: boolean }

export interface PreviewAudio {
  /** 이전 소리를 즉시 끊고 url을 0 → PREVIEW_VOLUME으로 페이드인하며 재생 */
  start(url: string): Promise<StartResult>;
  /** 재생 중이 아니면 소리는 건드리지 않는다. 정지 알림(onStop)은 항상 보낸다 */
  stop(options?: StopOptions): void;
  /** 30초 클립이 끝까지 재생됨 */
  onEnded(listener: () => void): () => void;
  /** 재생 도중 오디오 오류 (주소 만료 등) */
  onError(listener: () => void): () => void;
  /** 누군가 정지를 요청함. 미리듣기를 준비 중인 카드가 시작을 포기하는 데 쓴다 */
  onStop(listener: () => void): () => void;
}

interface Deps {
  createAudio?: () => AudioLike;
  /** 페이드 진행을 잴 시계 (테스트에서 가짜 타이머와 맞춘다) */
  now?: () => number;
}

function subscribe(set: Set<() => void>, listener: () => void): () => void {
  set.add(listener);
  return () => { set.delete(listener); };
}

export function createPreviewAudio({
  createAudio = () => new Audio(),
  now = () => performance.now(),
}: Deps = {}): PreviewAudio {
  let element: AudioLike | null = null;
  /** 소리가 나는 중이거나 나려고 하는 중 (페이드아웃 중 포함) */
  let active = false;
  let fade: { timer: ReturnType<typeof setTimeout>; out: boolean } | null = null;
  /** start/stop마다 올린다. 늦게 끝난 play()가 새 재생을 건드리지 않게 */
  let generation = 0;
  const ended = new Set<() => void>();
  const errored = new Set<() => void>();
  const stopped = new Set<() => void>();

  const cancelFade = () => {
    if (fade) clearTimeout(fade.timer);
    fade = null;
  };

  /** 페이드 없이 바로 정지하고 볼륨을 되돌린다 */
  const halt = (el: AudioLike) => {
    cancelFade();
    el.pause();
    el.volume = PREVIEW_VOLUME;
    active = false;
  };

  const audio = (): AudioLike => {
    if (element) return element;
    const el = createAudio();
    el.addEventListener('ended', () => {
      if (!active) return;
      cancelFade();
      el.volume = PREVIEW_VOLUME;
      active = false;
      ended.forEach(fn => fn());
    });
    el.addEventListener('error', () => {
      if (!active) return;
      halt(el);
      errored.forEach(fn => fn());
    });
    element = el;
    return el;
  };

  const runFade = (el: AudioLike, from: number, to: number, ms: number, done?: () => void) => {
    cancelFade();
    const t0 = now();
    const out = to < from;
    el.volume = from;
    const step = () => {
      const k = Math.min(1, (now() - t0) / ms);
      el.volume = from + (to - from) * k;
      if (k >= 1) {
        fade = null;
        done?.();
        return;
      }
      fade = { timer: setTimeout(step, STEP_MS), out };
    };
    fade = { timer: setTimeout(step, STEP_MS), out };
  };

  return {
    async start(url) {
      const el = audio();
      const mine = ++generation;
      cancelFade();
      if (active) el.pause(); // 이전 소리(페이드아웃 중이어도)는 즉시 끊는다
      active = true;
      el.volume = 0;
      el.src = url;
      runFade(el, 0, PREVIEW_VOLUME, FADE_IN_MS);
      try {
        await el.play();
      } catch (e) {
        if (mine !== generation) return 'error'; // 이미 정지·다른 재생으로 바뀜 (호출한 쪽도 무시한다)
        halt(el);
        return e instanceof Error && e.name === 'NotAllowedError' ? 'blocked' : 'error';
      }
      return 'playing';
    },

    stop({ immediate = false } = {}) {
      generation++;
      if (active && element) {
        const el = element;
        if (immediate) halt(el);
        else if (!fade?.out) runFade(el, el.volume, 0, FADE_OUT_MS, () => halt(el));
      }
      stopped.forEach(fn => fn());
    },

    onEnded: listener => subscribe(ended, listener),
    onError: listener => subscribe(errored, listener),
    onStop: listener => subscribe(stopped, listener),
  };
}

// 앱 전체에서 쓰는 하나. Audio는 처음 재생할 때 만든다 (node·SSR에서 import해도 안전)
let shared: PreviewAudio | null = null;
const instance = (): PreviewAudio => (shared ??= createPreviewAudio());

export const startPreview = (url: string): Promise<StartResult> => instance().start(url);
export const stopPreview = (options?: StopOptions): void => instance().stop(options);
export const onEnded = (listener: () => void): (() => void) => instance().onEnded(listener);
export const onError = (listener: () => void): (() => void) => instance().onError(listener);
export const onStop = (listener: () => void): (() => void) => instance().onStop(listener);
