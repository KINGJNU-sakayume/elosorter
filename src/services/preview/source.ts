import type { Track } from '../../core/types';

/**
 * 미리듣기 출처. 지금은 iTunes Search API(itunes.ts) 하나지만, 정책 문제로 바꿔야 할 때
 * 이 인터페이스만 맞추면 되도록 출처를 뒤에 숨긴다 (docs/HOVER_PREVIEW.md 2절).
 */
export interface PreviewSource {
  /**
   * 곡의 30초 미리듣기 주소. 맞는 곡이 없으면 null.
   * 네트워크 문제로 알 수 없을 때는 예외를 던진다 (캐시는 이 경우를 기억하지 않는다).
   * signal이 취소되면 아직 보내지 않은 요청은 보내지 않는다.
   */
  resolve(track: Track, signal?: AbortSignal): Promise<string | null>;
}
