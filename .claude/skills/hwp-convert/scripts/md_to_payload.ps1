<#
  md_to_payload.ps1 — Markdown 문서를 rhwp에 붙여넣을 HTML로 바꿔 클립보드에 올린다.

  사용법 (PowerShell 5.1에서는 한글 경로 때문에 이렇게 실행):
    $s = Get-Content -Raw -Encoding UTF8 "<skill>\scripts\md_to_payload.ps1"
    & ([scriptblock]::Create($s)) -Markdown "C:\...\문서.md" [-HtmlOut "C:\...\preview.html"] [-NoClipboard]

  하는 일
    1. 현재 클립보드 텍스트를 %TEMP%\rhwp_clipboard_backup.txt 에 백업 (restore_clipboard.ps1로 복구)
    2. Markdown → 서식 있는 HTML (그림은 JPEG data URI로 내장)
    3. 클립보드에 "RHWPBRIDGE:" + HTML 을 올림 → rhwp 페이지의 bridge.js 가 받아서 붙여넣음
#>
param(
    [Parameter(Mandatory = $true)][string]$Markdown,
    [string]$HtmlOut,
    [switch]$NoClipboard,
    [int]$LeadImageWidth = 500,   # 문서 맨 앞(첫 제목 전) 그림의 폭(px)
    [int]$ImageWidth = 346,       # 그 밖의 그림 폭(px). A4 본문 폭은 약 640px
    [long]$JpegQuality = 90
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$FONT = "font-family:'맑은 고딕'"
$RED = '#B0301F'
$mdPath = (Resolve-Path $Markdown).Path
$mdDir = Split-Path $mdPath
$lines = [IO.File]::ReadAllLines($mdPath, [Text.Encoding]::UTF8)

function Esc([string]$t) { $t.Replace('&', '&amp;').Replace('<', '&lt;').Replace('>', '&gt;') }
function Inline([string]$t) {
    $t = Esc $t
    $t = [regex]::Replace($t, '\*\*(.+?)\*\*', '<b>$1</b>')
    $t = [regex]::Replace($t, '(?<![\*\w])\*(?!\s)(.+?)(?<!\s)\*(?![\*\w])', '<i>$1</i>')
    $t = [regex]::Replace($t, '`([^`]+)`', '$1')
    $t = [regex]::Replace($t, '\[([^\]]+)\]\(([^)]+)\)', '$1')   # 링크는 글자만 남김
    return $t
}
function Para([string]$html, [string]$extra = '') { "<p style=`"text-align:left`"><span style=`"$FONT;font-size:11pt;$extra`">$html</span></p>" }
function Heading([string]$text, [int]$size, [string]$color) { "<p style=`"text-align:left`"><span style=`"$FONT;font-size:${size}pt;font-weight:bold;color:$color`">$(Inline $text)</span></p>" }
function Note([string]$text) { "<p style=`"text-align:center`"><span style=`"$FONT;font-size:9pt;font-style:italic;color:#666666`">$(Inline $text)</span></p>" }

$jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
$ep = New-Object System.Drawing.Imaging.EncoderParameters 1
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, $JpegQuality)
function ImageTag([string]$rel, [int]$width) {
    $p = if ([IO.Path]::IsPathRooted($rel)) { $rel } else { Join-Path $mdDir ([Uri]::UnescapeDataString($rel)) }
    if (-not (Test-Path $p)) { Write-Warning "그림 없음, 건너뜀: $p"; return $null }
    $img = [System.Drawing.Image]::FromFile($p)
    try {
        $h = [int][math]::Round($width * $img.Height / $img.Width)
        $ms = New-Object IO.MemoryStream
        $img.Save($ms, $jpeg, $ep)
    } finally { $img.Dispose() }
    $S.images++
    "<p style=`"text-align:center`"><img src=`"data:image/jpeg;base64,$([Convert]::ToBase64String($ms.ToArray()))`" width=`"$width`" height=`"$h`"></p>"
}

$out = New-Object System.Text.StringBuilder
$S = @{ images = 0; list = $null; table = $null; caption = $null }
$seenHeading = $false
$para = New-Object System.Collections.Generic.List[string]


$S.caption = $null

function Flush-Para {
    if ($para.Count) { [void]$out.Append((Para (Inline ($para -join ' ')))); $para.Clear() }
}
function Flush-List {
    if ($S.list) { [void]$out.Append("</$($S.list)>"); $S.list = $null }
}
function Flush-Table {
    if ($S.table) {
        $rows = @($S.table) | Where-Object { $_ -notmatch '^\s*\|?\s*:?-{3,}' }
        $h = '<table border="1" style="border-collapse:collapse">'
        $first = $true
        foreach ($r in $rows) {
            $cells = $r.Trim().Trim('|').Split('|')
            $tag = if ($first) { 'th' } else { 'td' }
            $h += '<tr>' + (($cells | ForEach-Object { "<$tag style=`"padding:4px`"><span style=`"$FONT;font-size:10pt`">$(Inline $_.Trim())</span></$tag>" }) -join '') + '</tr>'
            $first = $false
        }
        [void]$out.Append($h + '</table>')
        $S.table = $null
    }
}
function Flush-Caption {
    if ($S.caption) { [void]$out.Append((Note $S.caption)); $S.caption = $null }
}
function Flush-All { Flush-Para; Flush-List; Flush-Table }

foreach ($raw in $lines) {
    $line = $raw.TrimEnd()
    $t = $line.Trim()

    if ($t -match '^!\[(.*?)\]\((.+?)\)$') {
        Flush-All; Flush-Caption
        $w = if ($seenHeading) { $ImageWidth } else { $LeadImageWidth }
        $tag = ImageTag $Matches[2] $w
        if ($tag) { [void]$out.Append($tag); $S.caption = $Matches[1] }
        continue
    }
    if ($t -match '^\*(?!\*)(.+)\*$' -and $t -notmatch '^\*\*') {
        # 한 줄 전체가 기울임 → 사진 설명/주석. 바로 앞 그림의 alt 대신 이걸 설명으로 씀
        Flush-All; $S.caption = $null
        [void]$out.Append((Note $Matches[1])); continue
    }
    if ($t -eq '') { Flush-All; continue }   # 빈 줄 다음의 기울임 줄도 그림 설명으로 인정
    Flush-Caption

    if ($t -match '^(#{1,6})\s+(.+)$') {
        Flush-All; $seenHeading = $true
        $lv = $Matches[1].Length; $text = $Matches[2]
        $h = switch ($lv) { 1 { Heading $text 18 $RED } 2 { Heading $text 14 $RED } default { Heading $text 12 '#333333' } }
        [void]$out.Append($h); continue
    }
    if ($t -match '^[-*+]\s+(.+)$') {
        Flush-Para; Flush-Table
        if ($S.list -ne 'ul') { Flush-List; [void]$out.Append('<ul>'); $S.list = 'ul' }
        [void]$out.Append("<li><span style=`"$FONT;font-size:11pt`">$(Inline $Matches[1])</span></li>"); continue
    }
    if ($t -match '^\d+[.)]\s+(.+)$') {
        # 번호 목록은 번호를 글자로 남긴다 (rhwp 자동 번호 붙여넣기는 확인 안 됨)
        Flush-All; [void]$out.Append((Para (Inline $t))); continue
    }
    if ($t -match '^\|.*\|$') { Flush-Para; Flush-List; if (-not $S.table) { $S.table = @() }; $S.table += $t; continue }
    if ($t -match '^(-{3,}|\*{3,}|_{3,})$') { Flush-All; continue }   # 가로줄은 생략
    if ($t -match '^>\s?(.*)$') { Flush-List; Flush-Table; $para.Add($Matches[1]); continue }

    Flush-List; Flush-Table
    $para.Add($t)
}
Flush-All; Flush-Caption

$html = $out.ToString()
if ($HtmlOut) {
    [IO.File]::WriteAllText($HtmlOut, "<!DOCTYPE html><meta charset=`"utf-8`"><body style=`"max-width:680px;margin:2em auto`">$html</body>", (New-Object Text.UTF8Encoding $false))
    "미리보기 HTML: $HtmlOut"
}
if (-not $NoClipboard) {
    $backup = Join-Path $env:TEMP 'rhwp_clipboard_backup.txt'
    $old = Get-Clipboard -Raw -ErrorAction SilentlyContinue
    if ($old -and -not $old.StartsWith('RHWPBRIDGE:')) { [IO.File]::WriteAllText($backup, $old); "클립보드 백업: $backup ($($old.Length)자)" }
    elseif (-not $old) { if (Test-Path $backup) { Remove-Item $backup }; '클립보드에 텍스트 없음 (백업 안 함)' }
    Set-Clipboard -Value ('RHWPBRIDGE:' + $html)
    "클립보드에 올림: 그림 $($S.images)장, $([math]::Round($html.Length / 1KB)) KB"
} else {
    "HTML 생성: 그림 $($S.images)장, $([math]::Round($html.Length / 1KB)) KB (클립보드는 건드리지 않음)"
}
