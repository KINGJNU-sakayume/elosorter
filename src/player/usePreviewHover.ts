import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import type { Track } from '../core/types';
import { previewResolver, type PreviewResolver } from '../services/preview/cache';
import { isPreviewEnabled, usePreviewEnabled } from '../services/preview/enabled';
import { usePlayer } from './context';
import * as sharedAudio from './previewAudio';
import type { PreviewAudio } from './previewAudio';

/**
 * 비교 카드 앨범 아트의 호버 미리듣기 (docs/HOVER_PREVIEW.md 3.1~3.3절).
 * 상태 기계(createPreviewHover)는 React와 떼어 두어 가짜 타이머로 테스트한다.
 */

/** 마우스가 아트 위에 이만큼 머물러야 재생 */
export const HOVER_DELAY_MS = 300;
/** 쌍이 화면에 뜨고 이만큼 뒤에 두 곡의 주소를 미리 조회 */
export const PREFETCH_DELAY_MS = 400;

/**
 * idle: 아무것도 안 함 / loading: 0.3초 대기·조회·오디오 로딩 중 / playing: 재생 중
 * none: 맞는 곡을 못 찾음 / blocked: 브라우저가 소리 재생을 막음
 */
export type PreviewState = 'idle' | 'loading' | 'playing' | 'none' | 'blocked';

export interface PreviewHoverDeps {
  track: Track;
  isEnabled: () => boolean;
  resolver: Pick<PreviewResolver, 'resolve' | 'peek' | 'invalidate'>;
  audio: Pick<PreviewAudio, 'start' | 'stop' | 'onEnded' | 'onError' | 'onStop'>;
  /** Spotify 소리를 멈춘다 (PlayerProvider가 감싼 pause) */
  pausePlayer: () => void;
  onChange: (state: PreviewState) => void;
}

export interface PreviewHover {
  readonly state: PreviewState;
  pointerEnter(pointerType: string): void;
  pointerLeave(pointerType: string): void;
  pointerDown(pointerType: string): void;
  /** detail 0 = 키보드로 누름. pointerType은 click 이벤트가 알려 주면 넘긴다 */
  click(event: { detail: number; pointerType?: string }): void;
  prefetch(): void;
  /** unmount: 이 카드의 소리를 페이드아웃으로 멈추고 대기 중인 조회를 취소 */
  dispose(): void;
}

export function createPreviewHover(deps: PreviewHoverDeps): PreviewHover {
  const { track, resolver, audio } = deps;
  let state: PreviewState = 'idle';
  /** 시작·정지마다 올린다. 늦게 끝난 조회·재생은 자기 번호가 아니면 버린다 */
  let token = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** 이 카드가 오디오를 틀었다 (멈출 책임이 있다) */
  let owns = false;
  /** 재생 오류 뒤 다시 조회는 한 번만 */
  let retried = false;
  /** 시작하면서 부른 pausePlayer가 일으킨 정지 알림은 무시한다 */
  let selfStopping = false;
  let lastPointer = 'mouse';
  const abort = new AbortController();

  const set = (next: PreviewState) => {
    if (state === next) return;
    state = next;
    deps.onChange(next);
  };
  const cancelTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const busy = () => state === 'loading' || state === 'playing';

  const play = async (mine: number, url: string) => {
    owns = true;
    const result = await audio.start(url);
    if (mine !== token) return;
    if (result === 'playing') set('playing');
    else {
      owns = false;
      if (result === 'blocked') set('blocked');
      else retry(mine);
    }
  };

  const load = (mine: number) => {
    // 캐시에 있으면 사용자 동작 안에서 바로 재생한다 (iOS는 동작 밖의 play()를 막는다)
    const cached = resolver.peek(track.id);
    if (cached !== undefined) {
      if (cached === null) set('none');
      else void play(mine, cached);
      return;
    }
    resolver.resolve(track, abort.signal).then(
      url => {
        if (mine !== token) return; // 로딩 중에 나갔거나 다른 소리가 시작됨
        if (url === null) set('none');
        else void play(mine, url);
      },
      () => { if (mine === token) set('idle'); },
    );
  };

  const retry = (mine: number) => {
    if (retried) {
      set('none');
      return;
    }
    retried = true;
    resolver.invalidate(track.id);
    load(mine);
  };

  /** 3.2의 2~3단계: Spotify를 먼저 멈추고, 주소를 얻어 재생 */
  const begin = () => {
    timer = null;
    if (!deps.isEnabled()) {
      set('idle');
      return;
    }
    selfStopping = true;
    try { deps.pausePlayer(); } finally { selfStopping = false; }
    const mine = ++token;
    retried = false;
    set('loading');
    load(mine);
  };

  /** 이 카드의 미리듣기를 멈춘다 (마우스 이탈·다시 탭·unmount: 페이드아웃) */
  const stopHere = () => {
    cancelTimer();
    token++;
    set('idle');
    if (owns) {
      owns = false;
      audio.stop();
    }
  };

  const unsubscribe = [
    audio.onStop(() => {
      if (selfStopping || !busy()) return;
      // 다른 카드나 Spotify가 시작됨 → 이 카드는 시작을 포기한다
      cancelTimer();
      token++;
      owns = false;
      set('idle');
    }),
    audio.onEnded(() => {
      if (state !== 'playing') return;
      owns = false;
      set('idle');
    }),
    audio.onError(() => {
      if (state !== 'playing') return;
      owns = false;
      set('loading');
      retry(token);
    }),
  ];

  return {
    get state() { return state; },

    pointerEnter(pointerType) {
      if (pointerType !== 'mouse' || !deps.isEnabled() || busy()) return;
      cancelTimer();
      set('loading');
      timer = setTimeout(begin, HOVER_DELAY_MS);
    },

    pointerLeave(pointerType) {
      // 터치는 탭이 끝날 때 pointerleave가 오므로 마우스만 본다
      if (pointerType !== 'mouse') return;
      stopHere();
    },

    pointerDown(pointerType) {
      lastPointer = pointerType;
    },

    click({ detail, pointerType }) {
      const type = pointerType || lastPointer;
      const keyboard = detail === 0;
      if (!keyboard && type !== 'touch' && type !== 'pen') return; // 마우스 클릭은 아무 일도 하지 않는다
      if (!deps.isEnabled()) return;
      if (busy()) stopHere();
      else {
        cancelTimer();
        begin();
      }
    },

    prefetch() {
      if (!deps.isEnabled() || resolver.peek(track.id) !== undefined) return;
      resolver.resolve(track, abort.signal).catch(() => {});
    },

    dispose() {
      unsubscribe.forEach(fn => fn());
      stopHere();
      abort.abort();
    },
  };
}

const AUDIO: PreviewHoverDeps['audio'] = {
  start: sharedAudio.startPreview,
  stop: sharedAudio.stopPreview,
  onEnded: sharedAudio.onEnded,
  onError: sharedAudio.onError,
  onStop: sharedAudio.onStop,
};

export interface PreviewHoverBinding {
  enabled: boolean;
  state: PreviewState;
  handlers: {
    onPointerEnter: (e: PointerEvent) => void;
    onPointerLeave: (e: PointerEvent) => void;
    onPointerDown: (e: PointerEvent) => void;
    onClick: (e: MouseEvent) => void;
  };
}

/** 설정이 꺼져 있으면 아무 일도 하지 않는다 (조회·미리 조회도 없음) */
export function usePreviewHover(track: Track): PreviewHoverBinding {
  const enabled = usePreviewEnabled();
  const { pause } = usePlayer();
  const [state, setState] = useState<PreviewState>('idle');
  const controller = useRef<PreviewHover | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const c = createPreviewHover({
      track,
      isEnabled: isPreviewEnabled,
      resolver: previewResolver,
      audio: AUDIO,
      pausePlayer: pause,
      onChange: setState,
    });
    controller.current = c;
    const prefetch = setTimeout(() => c.prefetch(), PREFETCH_DELAY_MS);
    return () => {
      clearTimeout(prefetch);
      c.dispose();
      if (controller.current === c) controller.current = null;
    };
  }, [enabled, track, pause]);

  return {
    enabled,
    state: enabled ? state : 'idle',
    handlers: {
      onPointerEnter: e => controller.current?.pointerEnter(e.pointerType),
      onPointerLeave: e => controller.current?.pointerLeave(e.pointerType),
      onPointerDown: e => controller.current?.pointerDown(e.pointerType),
      onClick: e => controller.current?.click({
        detail: e.detail,
        pointerType: (e.nativeEvent as globalThis.PointerEvent).pointerType,
      }),
    },
  };
}
