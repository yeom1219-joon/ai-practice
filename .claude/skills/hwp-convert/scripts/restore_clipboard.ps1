# md_to_payload.ps1 가 백업해 둔 클립보드 텍스트를 되돌리고 백업 파일을 지운다.
$backup = Join-Path $env:TEMP 'rhwp_clipboard_backup.txt'
if (Test-Path $backup) {
    Set-Clipboard -Value ([IO.File]::ReadAllText($backup))
    Remove-Item $backup
    "클립보드 복구됨 ($((Get-Clipboard -Raw).Length)자)"
} else {
    $cur = Get-Clipboard -Raw -ErrorAction SilentlyContinue
    if ($cur -and $cur.StartsWith('RHWPBRIDGE:')) { Set-Clipboard -Value ' '; '백업이 없어 붙여넣기용 데이터만 지움' }
    else { '백업 없음, 클립보드 그대로 둠' }
}
