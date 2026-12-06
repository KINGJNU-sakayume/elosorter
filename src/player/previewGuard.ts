import type { Player } from './context';
import type { StopOptions } from './previewAudio';

/**
 * 미리듣기와 Spotify 소리가 겹치지 않게 하는 PlayerProvider 쪽 조율 (docs/HOVER_PREVIEW.md 3.5절).
 * 소리를 끄는 데 시간을 쓰면 안 되므로 여기서는 모두 즉시 정지한다.
 */

type Controls = Pick<Player, 'play' | 'toggle' | 'cue' | 'pause'>;
type Stop = (options?: StopOptions) => void;

/**
 * Spotify를 움직이는 네 함수가 먼저 미리듣기를 즉시 멈추게 감싼다.
 * 원래 함수의 참조가 같으면 결과도 같게 쓰도록 호출 쪽에서 useMemo로 감싼다.
 */
export function guardPlayer({ play, toggle, cue, pause }: Controls, stop: Stop): Controls {
  const now = { immediate: true };
  return {
    play: uri => { stop(now); play(uri); },
    toggle: uri => { stop(now); toggle(uri); },
    cue: uri => { stop(now); return cue(uri); },
    pause: () => { stop(now); pause(); },
  };
}

/**
 * 우리 함수를 거치지 않고 Spotify가 시작된 경우(미디어 키, 다른 기기에서 넘겨받기 등)의 보호 장치.
 * isPlaying이 false → true로 바뀌는 순간에만 미리듣기를 즉시 멈춘다.
 * 처음부터 true이거나 true → true, true → false는 건드리지 않는다.
 */
export function createPlayingWatcher(initial: boolean, stop: Stop): (isPlaying: boolean) => void {
  let prev = initial;
  return isPlaying => {
    if (isPlaying && !prev) stop({ immediate: true });
    prev = isPlaying;
  };
}
