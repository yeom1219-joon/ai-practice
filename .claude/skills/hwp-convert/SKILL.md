---
name: hwp-convert
description: 문서(Markdown .md, 또는 .md 원본이 있는 Word/PDF 결과물)를 한글 HWP 파일(.hwp)로 변환하고, rhwp 웹 편집기(https://edwardkim.github.io/rhwp/)에서 다시 열어 제대로 변환됐는지 검사한다. 사용자가 "hwp로 만들어줘", "한글 파일로 변환", "hwp 파일로 저장", "한글 문서로 뽑아줘", "rhwp에서 확인해줘"라고 하거나, 레시피·보고서·과제 같은 문서를 한글(HWP) 형식으로 달라고 할 때는 형식 이름을 정확히 말하지 않아도 이 스킬을 쓴다. 이 PC에는 한컴오피스가 없으므로 HWP가 필요하면 다른 방법을 찾기 전에 이 스킬부터 본다.
---

# HWP 변환 (rhwp 웹 편집기 사용)

이 PC에는 한컴오피스·LibreOffice·Python·Node가 없다. 그래서 HWP 파일은 브라우저에서 돌아가는
rhwp 편집기의 **"HWP 형식으로 저장"** 으로 만든다. 서식 있는 HTML(그림 포함)을 rhwp에 붙여넣으면
글자 크기·색·굵기·글머리표·가운데 정렬 그림이 그대로 들어가고, 저장하면 진짜 HWP 5.0 파일
(OLE 컨테이너, `D0 CF 11 E0` 로 시작)이 나온다.

2026-12-05 `week1/돼지고기_감자_고추장찌개.md` 로 처음 성공했다(그림 7장, 4쪽, 1.5MB).

## 왜 사용자가 Ctrl+V 를 한 번 눌러야 하나

그림 데이터를 브라우저 안으로 넘기는 다른 길은 모두 막혀 있었다. 다시 시도하느라 시간을 쓰지 말 것:

- 앱 내장 브라우저에서 공개 사이트가 `http://localhost` 로 요청하면 `ERR_BLOCKED_BY_CLIENT` 로 막힌다(로컬 서버 불가).
- `navigator.clipboard.readText/writeText` 는 권한 거부, `execCommand('copy')` 도 실패.
- `computer` 도구로 누른 Ctrl+V 는 합성 키라서 실제 붙여넣기가 일어나지 않는다.
- 그림을 javascript_tool 글자로 직접 넘기면 수백 KB라 토큰 낭비가 너무 크다.

그래서 **클립보드 → 사용자의 진짜 Ctrl+V → 페이지에 심어 둔 bridge.js** 가 유일하게 확실한 통로다.
반대 방향(HWP 꺼내기)은 rhwp가 스스로 내려받기를 하므로 문제없다.

Claude in Chrome(크롬 확장)이 연결돼 있으면 `file_upload` 도구로 파일을 넣을 수 있을지도 모르지만 아직 확인하지 않았다.
연결이 안 돼 있으면 앱 내장 브라우저(`mcp__Claude_Browser__*`)로 진행하고 한 줄로 알린다.

## 작업 순서

스크립트 경로는 이 스킬 폴더 기준(`.claude/skills/hwp-convert/scripts/`).
PowerShell 5.1은 한글이 든 스크립트를 `-File` 로 돌리면 깨질 수 있으니 항상 이렇게 실행한다:

```powershell
$s = Get-Content -Raw -Encoding UTF8 "<스크립트 경로>"; & ([scriptblock]::Create($s)) <인자들>
```

### 1. 원본 준비

- **.md 가 있으면 그것을 원본으로 쓴다**(가장 확실). Word·PDF를 이미 만든 문서도 보통 같은 이름의 .md가 옆에 있다.
- .docx 만 있으면, 내용을 읽어(Word COM으로 `Documents.Open` → `Range.Text`, 그림은 별도 추출) 같은 구조의 .md를 먼저 만들고
  사용자에게 그 .md를 보여 준 뒤 진행한다. 이 경로는 아직 해 본 적이 없다.
- `md_to_payload.ps1` 이 이해하는 Markdown: `#`/`##`/`###` 제목, 문단, `-` 글머리표, `**굵게**`, `*기울임*`,
  한 줄짜리 그림 `![설명](상대경로)`, 그림 바로 아래 한 줄짜리 `*기울임*` 은 사진 설명, `|표|`(rhwp에서 확인 안 됨).
  번호 목록은 번호를 글자로 남긴다.

### 2. 미리 확인 (클립보드 건드리지 않음)

```powershell
& ([scriptblock]::Create($s)) -Markdown "<원본.md>" -HtmlOut "<스크래치>\preview.html" -NoClipboard
```

"그림 N장" 개수가 원본과 맞는지, 경고(그림 없음)가 없는지 본다.

### 3. 클립보드에 올리기

같은 명령을 `-NoClipboard` 없이 실행한다. 사용자의 기존 클립보드 글자는 `%TEMP%\rhwp_clipboard_backup.txt` 에 자동 백업된다.
이 단계부터 사용자가 다른 것을 복사하면 안 되므로 바로 다음 단계로 간다.

### 4. rhwp 열고 bridge 심기

1. `preview_start` 로 `https://edwardkim.github.io/rhwp/` 를 연다(`navOk` 확인).
2. **"문서 복구" 창**이 뜨면 내용을 보고, Claude가 만든 시험 문서일 때만 "삭제", 아니면 "나중에".
3. 빈 새 문서인지 확인한다(`rhwpStudio.automation.getContext().hasDocument === true`). 아니면 `rhwpStudio.automation.execute('file:new-doc')`.
4. `scripts/bridge.js` 내용을 그대로 `javascript_tool` 로 실행한다. 결과가 `installed: true` 인지 본다.
5. `mcp__ccd_view__show_pane` (`pane: "preview"`) 로 브라우저 창을 앞으로 가져온다.

### 5. 사용자에게 Ctrl+V 부탁

`wrap_up` 의 질문으로 "rhwp 문서 안을 한 번 클릭하고 Ctrl+V 를 눌러 달라"고 부탁하고(버튼: "붙여넣었어요") 턴을 끝낸다.
다른 것을 복사하지 말아 달라고 함께 말한다.

답이 오면 `window.__bridge` 가 `{status:'pasted', imgs:N}` 인지, 아래 상태줄의 쪽 수가 늘었는지 확인하고
**곧바로 `restore_clipboard.ps1` 로 클립보드를 되돌린다.**
`status` 가 여전히 `waiting` 이면 페이지가 새로 고쳐졌거나 포커스가 없었던 것이다. bridge.js를 다시 실행하고 한 번 더 부탁한다.

### 6. HWP로 저장

1. `rhwpStudio.automation.execute('file:save-as-hwp')` 실행.
2. "다른 이름으로 저장" 창이 **두 번** 뜬다(첫 창에는 "암호 설정..." 버튼이 있다). 첫 창에서 파일 이름 칸을 세 번 클릭해 고르고
   원본과 같은 이름(확장자 없이)을 입력한 뒤 "확인", 두 번째 창도 "확인"(`find`/`read_page` 의 ref로 누르면 정확하다).
3. `window.__blobs` 에 `type: application/x-hwp` 인 Blob이 생겼는지 본다.
4. 파일은 내려받기로 저장되는데, **다운로드 폴더가 아니라 작업 폴더(`실습폴더`) 맨 위에 생겼다.** 못 찾으면
   `C:\Users\<사용자>` 아래에서 최근 10분 안의 `*.hwp` 를 찾는다. 찾은 파일을 원본 .md 가 있는 폴더로 옮긴다.

### 7. 검사 (rhwp에서 다시 열기)

1. **같은 파일인지**: 디스크 파일의 `Get-FileHash -Algorithm SHA256` 과 페이지의
   `crypto.subtle.digest('SHA-256', await window.__blobs.at(-1).blob.arrayBuffer())` 가 같아야 한다.
2. **진짜 HWP인지**: 첫 8바이트가 `D0 CF 11 E0 A1 B1 1A E1`, 파일 안에 `HWP Document File` 글자가 있어야 한다.
3. **다시 열기**: 같은 Blob으로 `File` 을 만들어 `#file-input` 에 `DataTransfer` 로 넣고 `change` 이벤트를 보낸다.
   그러면 `getContext()` 가 `sourceFormat: 'hwp', isDirty: false` 가 되고 탭 제목이 파일 이름으로 바뀐다.
4. **쪽마다 눈으로 확인**: `resize_window` 900×1250 → "쪽 맞춤" 버튼(`aria-label`/title에 '쪽 맞춤')을 누르고,
   `main` 안의 스크롤 영역(`scrollHeight > clientHeight` 인 div)을 쪽 높이(scrollHeight ÷ 쪽 수)만큼 내리며 스크린샷.
   마지막 쪽은 맨 아래로 한 번에 내려야 다시 그려진다. 원본의 제목·목록 항목 수·그림 수·설명이 다 있는지 세어 본다.
5. 끝나면 `resize_window` 를 `desktop` 으로 되돌린다. 탭은 사용자가 볼 수 있게 열어 둔다.

### 8. 보고

파일 위치(링크), 크기, 쪽 수, 검사 결과(해시 일치, HWP 5.0 서명, 다시 열기 성공, 쪽별 내용 확인)를 말하고
아래 "알려진 차이" 중 실제로 보인 것을 솔직히 적는다. 클립보드를 되돌렸다는 것도 말한다.

## 알려진 차이 (Word 버전과 비교)

- 문단 간격이 좁아 쪽 수가 줄어든다(Word 5쪽 → HWP 4쪽).
- 제목 아래 밑줄 같은 문단 테두리는 붙여넣기로 들어가지 않는다(넣으면 이상한 짧은 선이 생겨서 뺐다).
- "다음 문단과 함께" 를 붙여넣기로 지정할 수 없어 **작은 제목만 쪽 맨 아래에 남는 일**이 있다. 사용자는 그대로 두기를 골랐다.
  고치고 싶어 하면 한컴오피스에서 그 제목 문단에 "다음 문단과 함께"를 켜면 된다고 안내한다.
- 그림은 JPEG(품질 90)로 넣으므로 HWP 파일이 원본 PNG를 쓴 Word 파일보다 훨씬 작다(9.6MB → 1.5MB).
- 빈 줄로 시작하는 제목 앞 문단이 가운데 정렬을 물려받는 일이 있어, 모든 문단에 `text-align` 을 명시한다(스크립트가 이미 함).

## 하지 말 것

- 숨긴 Word를 COM으로 조작해 서식(스타일 글꼴·간격)을 바꾸지 말 것. 이 PC에서는 1초쯤 뒤 멈춘다.
  Word는 `Documents.Open` → `SaveAs2`/`ExportAsFixedFormat` 처럼 짧은 호출에만 쓴다.
- 로컬 서버, 클립보드 API, 합성 Ctrl+V 를 다시 시도하지 말 것(위 "왜" 참고).
- 사용자 클립보드를 원래대로 돌려놓지 않은 채 끝내지 말 것.
