import { describe, expect, it } from 'vitest';
import type { Track } from '../../core/types';
import { matchResult, normalize, type ItunesResult } from './itunes';

const track = (over: Partial<Track> = {}): Track => ({
  id: 't1', name: 'Hype Boy', artists: ['NewJeans'], album: 'NewJeans 1st EP', image: '', uri: 'spotify:track:t1',
  addedAt: null, durationMs: 179_000, tier: 1, rating: 1500, comparisons: 0, isNew: false, ...over,
});

const song = (over: Partial<ItunesResult> = {}): ItunesResult => ({
  kind: 'song', trackName: 'Hype Boy', artistName: 'NewJeans', trackTimeMillis: 179_500,
  previewUrl: 'https://audio.example/hype.m4a', ...over,
});

describe('normalize', () => {
  it('NFKC, 소문자, 괄호 안 내용·문장부호·공백 제거', () => {
    expect(normalize('Hype Boy')).toBe('hypeboy');
    expect(normalize('ＨＹＰＥ　ＢＯＹ')).toBe('hypeboy');
    expect(normalize("Don't Stop Me Now")).toBe('dontstopmenow');
    expect(normalize('Ditto [250 Remix]')).toBe('ditto');
    expect(normalize('밤양갱')).toBe('밤양갱');
  });

  it('괄호 속 feat 표기 제거', () => {
    expect(normalize('Peaches (feat. Daniel Caesar & Giveon)')).toBe('peaches');
    expect(normalize('Song (Feat. Someone) [Live]')).toBe('song');
  });
});

describe('matchResult', () => {
  it('제목·아티스트·길이가 맞으면 previewUrl', () => {
    expect(matchResult(track(), [song()])).toBe('https://audio.example/hype.m4a');
  });

  it('feat 표기가 한쪽에만 있어도 같은 제목', () => {
    const t = track({ name: 'Peaches (feat. Daniel Caesar & Giveon)', artists: ['Justin Bieber'], durationMs: 198_000 });
    const r = song({ trackName: 'Peaches', artistName: 'Justin Bieber, Daniel Caesar & Giveon', trackTimeMillis: 198_082 });
    expect(matchResult(t, [r])).toBe(r.previewUrl);
  });

  it('아티스트는 어느 쪽이 다른 쪽을 포함해도 통과', () => {
    expect(matchResult(track({ artists: ['NewJeans'] }), [song({ artistName: 'NewJeans & Friends' })])).not.toBeNull();
    expect(matchResult(track({ artists: ['IU & SUGA'] }), [song({ trackName: 'Hype Boy', artistName: 'IU' })])).not.toBeNull();
    expect(matchResult(track(), [song({ artistName: 'Someone Else' })])).toBeNull();
  });

  it('길이 차이 5000ms까지 허용, 넘으면 다른 녹음', () => {
    expect(matchResult(track({ durationMs: 180_000 }), [song({ trackTimeMillis: 185_000 })])).not.toBeNull();
    expect(matchResult(track({ durationMs: 180_000 }), [song({ trackTimeMillis: 185_001 })])).toBeNull();
  });

  it('통과한 후보 중 길이 차이가 가장 작은 것', () => {
    const results = [
      song({ trackTimeMillis: 183_000, previewUrl: 'far' }),
      song({ trackTimeMillis: 179_200, previewUrl: 'near' }),
      song({ trackTimeMillis: 176_000, previewUrl: 'mid' }),
    ];
    expect(matchResult(track(), results)).toBe('near');
  });

  it('길이 정보가 없으면 첫 번째 후보', () => {
    const results = [song({ previewUrl: 'first' }), song({ previewUrl: 'second' })];
    expect(matchResult(track({ durationMs: undefined }), results)).toBe('first');
    expect(matchResult(track(), [song({ trackTimeMillis: undefined, previewUrl: 'a' }), song({ trackTimeMillis: undefined, previewUrl: 'b' })])).toBe('a');
  });

  it('song이 아니거나 previewUrl이 없는 결과는 후보가 아니다', () => {
    expect(matchResult(track(), [song({ kind: 'music-video' }), song({ previewUrl: undefined })])).toBeNull();
  });

  it('통과가 없으면 null (리마스터처럼 제목이 다른 곡)', () => {
    expect(matchResult(track({ name: 'Yesterday - Remastered 2009', artists: ['The Beatles'], durationMs: 125_000 }), [
      song({ trackName: 'Yesterday', artistName: 'The Beatles', trackTimeMillis: 125_000 }),
    ])).toBeNull();
    expect(matchResult(track(), [])).toBeNull();
  });
});
