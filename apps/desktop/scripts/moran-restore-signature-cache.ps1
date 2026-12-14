# MoRan: 호스팅 러너는 실행마다 새로 떠서 서명 캐시가 비어 있다. 앞선 실행이 artifact 로 남긴 캐시를 되살린다.
# 캐시가 이어지면 런타임·dsh 의 PE(1.0.73 기준 149개)를 다시 서명하지 않는다. eSigner 는 서명마다 요금이 붙는다.
#
# 무엇을 믿나: 같은 저장소의 -Branch 에서 돈 실행이 올린 artifact 만 고른다. 포크의 PR 이 같은 이름으로 올린 것은 고르지 않는다.
# 캐시 항목은 쓸 때마다 다시 확인된다(windows-signature-cache.mjs: 서명 전 바이트의 해시, 서명 Valid·타임스탬프·인증서 지문).
#
# 캐시 폴더는 패키징이 쓰는 스크립트(windows-signature-cache-directory.ps1)로 먼저 만든다. 그래야 소유자·ACL 검사를 통과한다.
# 받은 파일은 그 폴더 아래에 풀려 ACL 을 물려받는다.
param(
  [Parameter(Mandatory = $true)][string]$Repository,
  [Parameter(Mandatory = $true)][string]$Branch,
  [Parameter(Mandatory = $true)][string]$ArtifactName,
  [Parameter(Mandatory = $true)][string]$CachePath
)
$ErrorActionPreference = 'Stop'

function Write-Result([int]$Entries, [string]$Source) {
  Write-Output "signature cache: $Entries entries ($Source)"
  if ($env:GITHUB_OUTPUT) { "entries=$Entries" >> $env:GITHUB_OUTPUT }
  if ($env:GITHUB_STEP_SUMMARY) { "| 서명 캐시 | |`n|---|---|`n| 항목 | $Entries |`n| 출처 | $Source |`n" >> $env:GITHUB_STEP_SUMMARY }
}

# 패키징과 같은 엔진(Windows PowerShell 5)으로 만든다.
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'windows-signature-cache-directory.ps1') -CachePath $CachePath
if ($LASTEXITCODE -ne 0) { throw "Signature cache directory could not be prepared ($LASTEXITCODE)" }
if (@(Get-ChildItem -LiteralPath $CachePath -Force).Count -ne 0) { throw "Signature cache directory is not empty: $CachePath" }

$listing = gh api "repos/$Repository/actions/artifacts?name=$ArtifactName&per_page=100"
if ($LASTEXITCODE -ne 0) { throw "Listing artifacts failed ($LASTEXITCODE)" }
$artifact = @(($listing | ConvertFrom-Json).artifacts | Where-Object {
    -not $_.expired -and $_.workflow_run.head_branch -eq $Branch -and $_.workflow_run.head_repository_id -eq $_.workflow_run.repository_id
  } | Sort-Object { [DateTime]$_.created_at } -Descending) | Select-Object -First 1
if (-not $artifact) {
  Write-Result 0 "없음(브랜치 $Branch 에 $ArtifactName artifact 가 없다)"
  exit 0
}

# 찾았는데 못 받으면 멈춘다. 빈 캐시로 이어 가면 전부 다시 서명하게 된다.
gh run download $artifact.workflow_run.id --repo $Repository --name $ArtifactName --dir $CachePath
if ($LASTEXITCODE -ne 0) { throw "Downloading signature cache artifact $($artifact.id) from run $($artifact.workflow_run.id) failed ($LASTEXITCODE)" }
$entries = @(Get-ChildItem -LiteralPath $CachePath -Directory | Where-Object Name -Match '^[a-f0-9]{64}$').Count
Write-Result $entries "실행 $($artifact.workflow_run.id) ($($artifact.created_at), $([math]::Round($artifact.size_in_bytes / 1MB, 1)) MiB)"
