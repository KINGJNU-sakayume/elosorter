import { useSyncExternalStore } from 'react';
import { LoaderCircle, Play } from 'lucide-react';
import type { Track } from '../../core/types';
import Cover from '../../components/ui/Cover';
import { fmtDuration } from '../../lib/format';
import { usePlayer } from '../../player/context';
import EmbedPlayer from '../../player/EmbedPlayer';
import PlayButton from '../../player/PlayButton';
import { usePreviewHover, type PreviewState } from '../../player/usePreviewHover';

interface Props {
  track: Track;
  side: 'A' | 'B';
  playKey: string;
}

const COARSE_QUERY = '(pointer: coarse)';
function subscribeCoarse(onChange: () => void) {
  const mq = window.matchMedia(COARSE_QUERY);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}
/** 손가락으로 누르는 기기인가. 터치에서는 호버가 없으므로 미리듣기 배지(▶)를 항상 보여 준다 */
function useCoarsePointer(): boolean {
  return useSyncExternalStore(subscribeCoarse, () => window.matchMedia(COARSE_QUERY).matches, () => false);
}

const BADGE_BASE = 'absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-1 bg-black/60 px-2 py-1 text-[11px] font-semibold text-white backdrop-blur-md lg:bottom-2.5 lg:left-2.5';
const BADGE = `${BADGE_BASE} rounded-full`;

/** 아트 왼쪽 아래의 작은 미리듣기 배지 (docs/HOVER_PREVIEW.md 3.4절) */
export function PreviewBadge({ state, coarse }: { state: PreviewState; coarse: boolean }) {
  switch (state) {
    case 'idle':
      // 마우스 환경에서는 호버(또는 키보드 포커스) 때만, 터치에서는 항상 작은 ▶
      return coarse
        ? <span className={BADGE} aria-hidden><Play size={11} fill="currentColor" strokeWidth={0} /></span>
        : (
          <span className={`${BADGE} opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100`} aria-hidden>
            <Play size={11} fill="currentColor" strokeWidth={0} />미리듣기
          </span>
        );
    case 'loading':
      return <span className={BADGE} aria-label="미리듣기 불러오는 중"><LoaderCircle size={12} className="animate-spin" aria-hidden /></span>;
    case 'playing':
      return (
        <span className={BADGE}>
          <span className="flex h-3 items-end gap-[2px]" aria-hidden>
            <span className="eq-bar" /><span className="eq-bar" /><span className="eq-bar" />
          </span>
          Apple 미리듣기
        </span>
      );
    case 'none':
      return <span className={BADGE}>미리듣기 없음</span>;
    case 'blocked':
      return <span className={`${BADGE_BASE} rounded-lg text-left leading-snug`}>화면을 한 번 누르면 미리듣기가 켜져요</span>;
  }
}

/**
 * 비교할 한 곡: 정사각형 아트 + 아래 곡 정보·재생. 폭은 부모 격자(sort-fit)가 정한다.
 * 이 화면에서 가장 큰 글자는 곡 제목이다. 로그인 전에는 재생 줄을 그리지 않는다
 * (안내는 화면 위쪽에 한 번만 나온다).
 * 아트: 마우스를 올리면 30초 미리듣기(Apple), 터치·펜 탭과 키보드로는 켜고 끈다.
 * 마우스 클릭은 아무 일도 하지 않는다 — 선택은 아래 5단계 버튼과 키 1~5로만 한다.
 */
export default function CompareCard({ track, side, playKey }: Props) {
  const player = usePlayer();
  const coarse = useCoarsePointer();
  const preview = usePreviewHover(track);
  const artists = track.artists.join(', ');
  const albumLine = `${track.album}${track.durationMs ? ` · ${fmtDuration(track.durationMs)}` : ''}`;
  const art = (
    <>
      <Cover src={track.image} className="absolute inset-0" />
      <span className="absolute top-2 left-2 flex size-7 items-center justify-center rounded-full bg-black/60 text-[13px] font-bold text-white backdrop-blur-md lg:top-2.5 lg:left-2.5 lg:size-[30px] lg:text-sm">
        {side}
      </span>
      {track.isNew && (
        <span className="absolute top-2 right-2 rounded-full bg-black/60 px-2 py-1 text-[11px] font-semibold text-white backdrop-blur-md">새 곡</span>
      )}
    </>
  );
  const artCls = 'group relative aspect-square w-full shrink-0 overflow-hidden rounded-xl shadow-art lg:rounded-2xl';
  const active = preview.state === 'loading' || preview.state === 'playing';
  return (
    <article className="flex min-w-0 animate-pop flex-col" aria-label={`${side}: ${track.name}`}>
      {preview.enabled
        ? (
          <button
            type="button"
            {...preview.handlers}
            aria-label={`${side}: ${track.name} — ${active ? '미리듣기 정지' : '미리듣기'}`}
            className={`${artCls} cursor-default`}
          >
            {art}
            <PreviewBadge state={preview.state} coarse={coarse} />
          </button>
        )
        : <div className={artCls}>{art}</div>}
      <div className="mt-2.5 min-w-0 lg:mt-3.5">
        {/* 좁은 화면은 칸이 좁아 두 줄까지 허용 (터치 기기에서는 title 툴팁을 볼 수 없다) */}
        <h2 className="line-clamp-2 text-[17px] leading-tight font-bold tracking-tight lg:line-clamp-1 lg:text-[22px]" title={track.name}>
          {track.name}
        </h2>
        <p className="truncate text-[13px] text-fg-2 lg:text-[15px]" title={`${artists} · ${albumLine}`}>
          {artists}<span className="max-lg:hidden"> · {albumLine}</span>
        </p>
        <p className="truncate text-xs text-fg-3 lg:hidden">{albumLine}</p>
      </div>
      {player.status !== 'off' && (
        <div className="mt-2">
          {player.status === 'embed'
            ? <EmbedPlayer trackId={track.id} title={track.name} />
            : <PlayButton uri={track.uri} label={`${side} ${track.name}`} hotkey={playKey} size="sm" />}
        </div>
      )}
    </article>
  );
}
