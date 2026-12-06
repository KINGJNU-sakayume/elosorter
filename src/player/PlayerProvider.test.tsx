import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { usePlayer } from './context';
import PlayerProvider from './PlayerProvider';
import { createPlayingWatcher, guardPlayer } from './previewGuard';

describe('PlayerProvider: isPlaying 전환 보호 장치', () => {
  it('isPlaying이 false에서 true로 바뀌면 stopPreview(immediate)가 불린다', () => {
    const stop = vi.fn();
    const watch = createPlayingWatcher(false, stop);
    watch(false);
    expect(stop).not.toHaveBeenCalled();
    watch(true);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledWith({ immediate: true });
    // 다시 멈췄다가 바깥에서 재생되면 또 멈춘다
    watch(false);
    watch(true);
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('true에서 false로 바뀌거나 계속 true면(처음부터 true 포함) 안 불린다', () => {
    const stop = vi.fn();
    const watch = createPlayingWatcher(true, stop);
    watch(true);
    watch(true);
    watch(false);
    expect(stop).not.toHaveBeenCalled();
  });
});

describe('PlayerProvider: play/toggle/cue/pause 감싸기', () => {
  it('Spotify를 움직이기 전에 미리듣기를 즉시 멈춘다', () => {
    const order: string[] = [];
    const stop = vi.fn((o?: { immediate?: boolean }) => { order.push(`stop:${o?.immediate}`); });
    const cancel = () => {};
    const guarded = guardPlayer({
      play: uri => { order.push(`play:${uri}`); },
      toggle: uri => { order.push(`toggle:${uri}`); },
      cue: uri => { order.push(`cue:${uri}`); return cancel; },
      pause: () => { order.push('pause'); },
    }, stop);
    guarded.play('a');
    guarded.toggle('b');
    expect(guarded.cue('c')).toBe(cancel);
    guarded.pause();
    expect(order).toEqual([
      'stop:true', 'play:a', 'stop:true', 'toggle:b', 'stop:true', 'cue:c', 'stop:true', 'pause',
    ]);
  });

  it('Provider 안에서 감싼 함수가 컨텍스트로 내려간다', () => {
    function Probe() {
      const p = usePlayer();
      return <span data-status={p.status} data-fns={[p.play, p.toggle, p.cue, p.pause].map(f => typeof f).join(',')} />;
    }
    const html = renderToStaticMarkup(<PlayerProvider><Probe /></PlayerProvider>);
    expect(html).toContain('data-status="off"');
    expect(html).toContain('data-fns="function,function,function,function"');
  });
});
