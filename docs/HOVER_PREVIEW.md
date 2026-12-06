# 호버 미리듣기 설계 (docs/HOVER_PREVIEW.md로 저장)

비교 화면의 앨범 아트에 마우스를 올리면 그 곡의 30초 미리듣기가 나오고, 아트 밖으로 나가면 멈춘다.
미리듣기는 Apple iTunes Search API에서 가져오고, 전곡 재생은 지금처럼 Spotify가 맡는다.

## 1. 결정 사항 (바꾸지 말 것)

| 항목 | 결정 |
|---|---|
| 미리듣기 출처 | iTunes Search API의 `previewUrl` (30초, 키 없음). Spotify에는 쓸 수 있는 하이라이트 기능이 없다 |
| 시작 | 마우스가 아트 위에 0.3초 머물면 재생 |
| 정지 | 마우스가 아트 밖으로 나가면 즉시 정지(0.15초 페이드아웃). 고정 모드 없음 |
| 아트 클릭 선택 | 삭제. 선택은 5단계 버튼(`ChoiceScale`)과 키 1~5만 |
| 전곡 재생 | 기존 그대로: 재생 버튼, A/B 키, Space. Spotify Web Playback SDK 또는 Embed |
| 터치 기기 | 아트를 탭하면 미리듣기 재생, 다시 탭하면 정지. 선택 기록은 하지 않는다(지금과 같음) |
| 동시 재생 | 절대 금지. 미리듣기와 Spotify 소리는 한쪽이 시작되면 다른 쪽을 먼저 멈춘다 |

## 2. 정책 위험 (구현자가 알아야 할 것)

Spotify Developer Policy는 Spotify 콘텐츠를 다른 서비스의 스트림·콘텐츠와 통합하는 것(IV.5)과, Spotify 소리를 다른 오디오와 섞거나 겹치는 것(III.7)을 금지한다.
한 화면에서 Spotify 곡 정보에 Apple 소리를 붙이는 이 기능은 회색지대다. 개인용·비상업 앱이라 실제 집행 가능성은 낮지만, 걸리면 Spotify 앱(Client ID) 접근이 끊길 수 있다.
그래서 다음을 지킨다.

1. 소리를 절대 겹치지 않는다(1절 마지막 줄).
2. 미리듣기 배지에 출처를 적는다: "Apple 미리듣기".
3. 설정에서 끌 수 있게 한다(기본 켬). 끄면 iTunes 호출도 하지 않는다.
4. 출처는 `PreviewSource` 인터페이스 뒤에 둬서 나중에 바꿀 수 있게 한다(6절).

## 3. 동작 명세

### 3.1 상태

곡 카드(A, B 각각)마다 미리듣기 상태가 하나 있다.

- `idle`: 아무것도 안 함
- `loading`: 0.3초 대기 중이거나 iTunes 조회·오디오 로딩 중
- `playing`: 재생 중
- `none`: iTunes에서 맞는 곡을 못 찾음
- `blocked`: 브라우저가 소리 재생을 막음(`play()`가 `NotAllowedError`)

### 3.2 마우스(`pointerType === 'mouse'`)

1. 아트에 `pointerenter` → 0.3초(`HOVER_DELAY_MS`) 타이머. 그동안 `pointerleave`가 오면 취소하고 `idle`.
2. 타이머가 끝나면 `loading`으로 바꾸고 `player.pause()`를 먼저 호출해 Spotify 소리를 멈춘 뒤, 미리듣기 URL을 얻는다(캐시 → 없으면 조회).
3. URL이 `null`이면 `none`. URL이 있으면 오디오를 재생하고 `playing`.
4. `pointerleave` 또는 컴포넌트 unmount → 0.15초 페이드아웃 후 정지, `idle`. 로딩 중에 나가면 재생을 시작하지 않는다(요청 번호 `token`으로 판별).
5. 30초 클립이 끝나면 `idle`(반복 없음).
6. 다른 카드로 옮기면 앞 카드가 정지되고 새 카드가 시작된다. 오디오 요소는 앱 전체에 하나뿐이다.

### 3.3 터치·키보드

- `pointerType`이 `touch`/`pen`이거나 키보드(`click`의 `event.detail === 0`)로 아트 버튼을 눌렀을 때만 `onClick`이 동작한다. 재생 중이면 정지, 아니면 3.2의 2~3단계(지연 없이).
- 마우스 클릭은 아무 일도 하지 않는다.

### 3.4 배지 (아트 왼쪽 아래, 작게)

| 상태 | 표시 |
|---|---|
| idle | 마우스 환경에서는 호버 시에만 "▶ 미리듣기" (터치에서는 항상 작은 ▶) |
| loading | 회전하는 `LoaderCircle` |
| playing | 이퀄라이저(`eq-bar` 클래스 재사용) + "Apple 미리듣기" |
| none | "미리듣기 없음" |
| blocked | "화면을 한 번 누르면 미리듣기가 켜져요" |

기존 "이 곡 선택" 오버레이와 hover 어둡게 처리는 삭제한다.

### 3.5 Spotify와의 조율

- 미리듣기 시작 전: `player.pause()` 호출(Spotify SDK 정지, Embed 정지, 대기 중 재생 요청 취소).
- Spotify 재생 시작 전: 미리듣기 정지. `PlayerProvider`에서 `play`, `toggle`, `cue`, `pause`를 감싸 `stopPreview()`를 먼저 부른다. 감싼 함수는 `useCallback`/`useMemo`로 참조를 유지한다(`SortPhase`의 `useEffect(() => pause, [pause])`가 매 렌더 정리되지 않게).
- Embed 재생: `EmbedPlayer`의 `playback_started` 리스너와 `toggle`의 재생 분기에서 `stopPreview()`를 부른다.
- 선택·건너뛰기·되돌리기는 이미 `pause()`를 부르므로 그대로 미리듣기도 멈춘다.
- 쌍이 바뀌면 `CompareCard`가 새로 마운트되며(부모의 `key`) unmount 정리로 정지한다.
- 우리 함수를 거치지 않고 Spotify가 시작된 경우(미디어 키, 다른 기기에서 넘겨받기 등): `PlayerProvider`의 effect가 `player.isPlaying`이 false에서 true로 바뀌는 순간에만 `stopPreview({ immediate: true })`를 부른다(처음부터 true, true→true, true→false는 건드리지 않음). 바깥에서 시작된 Spotify가 이기고, 반대 방향(미리듣기 시작 시 Spotify 정지)은 기존대로 `player.pause()`가 맡는다.

## 4. iTunes 조회

### 4.1 요청

`GET https://itunes.apple.com/search?term={name} {artists[0]}&media=music&entity=song&limit=10&country=KR`

- 맞는 곡이 없으면 `country=US`로 한 번 더(곡당 최대 2회).
- 브라우저에서 `fetch`가 CORS로 막히면(`TypeError`) 같은 요청을 `callback=` 파라미터를 붙인 JSONP로 다시 보낸다. 둘 다 안 되면 `null`로 처리하고 한 번만 `console.warn`.
- 요청은 한 줄로만 보낸다(동시 1개). 요청 사이 최소 간격 `ITUNES_MIN_INTERVAL_MS = 3500`(분당 약 20회 제한 대비).

### 4.2 맞춤 규칙

후보는 `kind === 'song'`이고 `previewUrl`이 있는 결과만.

- `normalize(s)`: NFKC → 소문자 → `(...)`·`[...]` 안 내용 제거 → 문장부호·공백 제거.
- 제목: `normalize(trackName) === normalize(track.name)`.
- 아티스트: `normalize(artistName)`에 `normalize(track.artists[0])`가 들어 있거나 그 반대.
- 길이: `track.durationMs`와 `trackTimeMillis`가 둘 다 있으면 차이가 5000ms 이하.
- 통과한 후보 중 길이 차이가 가장 작은 것(길이 정보가 없으면 첫 번째).
- 통과가 없으면 `null`.

### 4.3 캐시

- 메모리 `Map`과 `localStorage` 키 `elo:preview-cache.v1`(JSON: `{ [trackId]: { url: string | null, at: number } }`).
- 찾은 URL은 30일, `null`(못 찾음)은 7일 유효. 만료되면 다시 조회.
- 오디오 재생이 오류(`error` 이벤트)로 실패하면 그 곡의 캐시 항목을 지우고 한 번만 다시 조회한다.
- 세션(`eloState`)과 Life Hub 동기화 문서에는 절대 넣지 않는다(동기화 크기 보호). 용량 초과로 저장 실패하면 메모리만 쓴다.
- 항목이 500개를 넘으면 `at`이 오래된 것부터 지운다.

### 4.4 미리 조회

비교 쌍이 화면에 뜨고 0.4초 뒤에 A·B 두 곡의 URL을 미리 조회한다(캐시에 있으면 건너뜀). 호버 시점에는 보통 캐시에서 바로 나온다.

## 5. 오디오 모듈

`src/player/previewAudio.ts`: 앱 전체에 `HTMLAudioElement` 하나.

- `startPreview(url): Promise<'playing' | 'blocked' | 'error'>`: 이전 소리를 즉시 끊고, 볼륨 0에서 `PREVIEW_VOLUME = 0.8`까지 0.12초 페이드인.
- `stopPreview()`: 0.15초 페이드아웃 후 `pause()`하고 볼륨을 되돌린다. 재생 중이 아니면 아무것도 안 한다. 즉시 다시 `startPreview`가 오면 페이드아웃을 취소한다.
- `stopPreview({ immediate: true })`: 페이드 없이 바로 `pause()`한다. 페이드아웃 도중에 오면 페이드를 취소하고 바로 멈춘다.
  - 즉시 정지: Spotify 소리가 시작되는 모든 경로 — `PlayerProvider`가 감싼 `play`·`toggle`·`cue`, `isPlaying` 전환 effect, `EmbedPlayer`의 `playback_started`와 `toggle` 재생 분기. 감싼 `pause`(선택·건너뛰기·되돌리기 포함)도 즉시 정지. 겹침 방지가 목적이라 소리를 끄는 데 시간을 쓰지 않는다.
  - 페이드 정지(기본): 마우스가 아트를 떠날 때와 컴포넌트 unmount만. Spotify 소리가 끼어 있지 않아 겹칠 일이 없다.
  - 반대 방향은 그대로: 미리듣기를 시작하기 전에 `player.pause()`를 먼저 부르고, 미리듣기는 0.12초 페이드인으로 시작한다.
- `onEnded`와 `onError` 콜백 등록 함수 제공.
- 페이드는 `setTimeout`/`requestAnimationFrame` 중 하나로 하되, 테스트에서 가짜 타이머로 검증할 수 있게 시간은 `now()`를 주입받는다.

## 6. 파일 변경 목록

| 파일 | 변경 |
|---|---|
| `src/services/preview/source.ts` (신규) | `interface PreviewSource { resolve(track: Track): Promise<string \| null> }` |
| `src/services/preview/itunes.ts` (신규) | 4.1~4.2 구현. `normalize`, `matchResult`, 요청 줄, JSONP 대체 |
| `src/services/preview/cache.ts` (신규) | 4.3 구현 |
| `src/services/preview/enabled.ts` (신규) | `localStorage` 키 `elo:preview-enabled.v1`(`'1'`/`'0'`, 기본 `'1'`). `isPreviewEnabled()`, `setPreviewEnabled()`, `subscribePreviewEnabled()`, 훅 `usePreviewEnabled()`(`useSyncExternalStore`) |
| `src/player/previewAudio.ts` (신규) | 5절 |
| `src/player/usePreviewHover.ts` (신규) | 3.1~3.3 상태 기계와 이벤트 핸들러를 돌려주는 훅 |
| `src/player/PlayerProvider.tsx` | 3.5의 함수 감싸기 |
| `src/player/EmbedPlayer.tsx` | 3.5의 `stopPreview()` 호출 |
| `src/phases/sort/CompareCard.tsx` | `onPick` prop 삭제, 아트 클릭 선택·"이 곡 선택" 오버레이 삭제, 훅과 배지 연결 |
| `src/phases/sort/SortPhase.tsx` | `CompareCard`에 넘기던 `onPick` 두 줄 삭제 |
| `src/components/SettingsModal.tsx` | "호버 미리듣기 (Apple 미리듣기)" 켬/끔 `Segmented` 한 줄 추가 |
| `README.md` | 마우스 클릭 선택 문장 삭제, 호버 미리듣기 설명과 Apple 출처·정책 주의 한 단락 추가 |

설정이 꺼져 있으면 훅은 아무 일도 하지 않고(배지도 없음), iTunes 호출·미리 조회도 하지 않는다.

## 7. 건드리지 않는 것

레이팅 엔진, 5단계 척도와 키 매핑, 쌍 고르기, Life Hub 동기화·세션 스키마, Spotify 로그인과 재생 큐(`playQueue.ts`), 티어 분류 화면의 자동 재생(`cue`).
새 npm 의존성을 추가하지 않는다.

## 8. 테스트

- `itunes.test.ts`: `normalize`와 `matchResult` — 괄호·feat 제거, 아티스트 포함 비교, 길이 허용 범위, 후보 선택, 통과 없음 → `null`.
- `cache.test.ts`: 만료(30일/7일), 500개 상한, 저장 실패 시 메모리만 사용.
- `previewAudio.test.ts`: 가짜 `Audio`와 가짜 타이머로 페이드인·페이드아웃, 정지 직후 재시작 시 페이드아웃 취소, 이전 소리 즉시 끊기.
- `usePreviewHover.test.tsx`: 0.3초 전 이탈 시 재생 안 함, 로딩 중 이탈 시 재생 시작 안 함, `null` URL → `none`, `NotAllowedError` → `blocked`, 터치 탭 토글, 마우스 클릭 무동작.
- 기존 `npm run lint`, `npm test`, `npm run build`가 모두 통과해야 한다.

## 9. 수동 확인 (실기기)

1. 데스크톱 Chrome: 아트에 올리면 약 0.3초 뒤 소리, 나가면 즉시 멈춤. A에서 B로 옮기면 A는 멈추고 B 시작.
2. Spotify 전곡 재생 중에 다른 곡 아트에 올리면 Spotify는 멈추고 미리듣기만 나옴. 그 상태에서 재생 버튼을 누르면 미리듣기는 멈추고 Spotify만 나옴. 두 소리가 겹치는 순간이 없어야 한다.
3. 선택 5단계 버튼과 키 1~5로 정상 기록, 아트 클릭은 아무 일도 없음.
4. 아이폰 Safari와 홈 화면 앱: 아트 탭으로 미리듣기 켜고 끄기.
5. 설정에서 끄면 배지가 사라지고 네트워크 탭에 `itunes.apple.com` 요청이 없음.
6. 리마스터·커버 곡처럼 맞춤이 애매한 곡에서 엉뚱한 곡이 나오지 않고 "미리듣기 없음"이 나옴.
