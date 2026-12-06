import { useSyncExternalStore } from 'react';

/**
 * 호버 미리듣기 켬/끔 (기본 켬). 세션(eloState)·Life Hub 동기화와 무관한 이 기기만의 설정이다.
 * 끄면 미리듣기 훅이 아무 일도 하지 않고 iTunes 요청도 보내지 않는다.
 */
export const PREVIEW_ENABLED_KEY = 'elo:preview-enabled.v1';

const listeners = new Set<() => void>();

export function isPreviewEnabled(): boolean {
  try {
    return localStorage.getItem(PREVIEW_ENABLED_KEY) !== '0';
  } catch {
    return true; // localStorage를 쓸 수 없는 환경
  }
}

export function setPreviewEnabled(on: boolean): void {
  try { localStorage.setItem(PREVIEW_ENABLED_KEY, on ? '1' : '0'); } catch { /* 저장 실패는 무시 */ }
  listeners.forEach(fn => fn());
}

export function subscribePreviewEnabled(onChange: () => void): () => void {
  listeners.add(onChange);
  // 다른 탭에서 바꾼 경우
  const onStorage = (e: StorageEvent) => { if (e.key === PREVIEW_ENABLED_KEY) onChange(); };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

export function usePreviewEnabled(): boolean {
  return useSyncExternalStore(subscribePreviewEnabled, isPreviewEnabled, () => true);
}
