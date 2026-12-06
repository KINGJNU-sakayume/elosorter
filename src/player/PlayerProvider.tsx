import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLoggedIn } from '../hooks/useAuth';
import { useToast } from '../state/context';
import { PlayerContext } from './context';
import { stopPreview } from './previewAudio';
import { createPlayingWatcher, guardPlayer } from './previewGuard';
import { useSpotifyPlayer } from './useSpotifyPlayer';

export default function PlayerProvider({ children }: { children: ReactNode }) {
  const loggedIn = useLoggedIn();
  const toast = useToast();
  const onError = useCallback((message: string) => toast(message, 'error'), [toast]);
  const player = useSpotifyPlayer(loggedIn, onError);
  const { play, toggle, cue, pause, isPlaying } = player;

  // Spotify를 움직이기 전에 미리듣기를 먼저 즉시 멈춘다. 원래 함수들의 참조가 안정적이므로
  // 감싼 함수도 렌더마다 바뀌지 않는다 (SortPhase의 useEffect(() => pause, [pause])가 매 렌더 정리되지 않게)
  const guarded = useMemo(() => guardPlayer({ play, toggle, cue, pause }, stopPreview), [play, toggle, cue, pause]);

  // 우리 함수를 거치지 않고 Spotify가 시작된 경우(미디어 키 등): false → true 전환에서만 미리듣기를 멈춘다
  const [watch] = useState(() => createPlayingWatcher(isPlaying, stopPreview));
  useEffect(() => { watch(isPlaying); }, [watch, isPlaying]);

  const value = useMemo(() => ({ ...player, ...guarded }), [player, guarded]);
  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}
