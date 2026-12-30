param(
  [string]$BeforeRoot=(Join-Path (Split-Path $PSScriptRoot -Parent) 'layout\prod'),
  [string]$AfterRoot=(Join-Path (Split-Path $PSScriptRoot -Parent) 'toggles\prod'),
  [string]$RunName=('rerun-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff')),
  [switch]$VerifyOnly
)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
if($VerifyOnly){
  & node (Join-Path $PSScriptRoot 'evidence.cjs') --verify
  if($LASTEXITCODE -ne 0){throw 'Archive verification failed.'}
  return
}
if($RunName -notmatch '^[a-zA-Z0-9_-]+$'){throw 'Use a new simple run name.'}
$old=(Resolve-Path -LiteralPath $BeforeRoot).Path
$new=(Resolve-Path -LiteralPath $AfterRoot).Path
foreach($root in @($old,$new)){
  foreach ($entry in @('node_modules','package.json','src\renderer\src\App.tsx')){
    if(!(Test-Path -LiteralPath (Join-Path $root $entry))){throw "Missing $entry under $root"}
  }
}
$target=Join-Path $PSScriptRoot $RunName
if(Test-Path -LiteralPath $target){throw 'Use a new run name.'}
New-Item -ItemType Directory -Path $target|Out-Null
foreach($script in @('README.md','check.cjs','fixture.tsx','compare.ps1','evidence.cjs','replay.ps1')){
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot $script) -Destination $target
}
foreach($run in @('before','after')){
  $cwd=if($run -eq 'before'){$old}else{$new}
  $expected=if($run -eq 'before'){1}else{0}
  Push-Location -LiteralPath $cwd
  try{
    & node (Join-Path $target 'check.cjs') $run
    if($LASTEXITCODE -ne $expected){throw "Unexpected $run status $LASTEXITCODE. Check $target\$run\report.json"}
  }finally{
    Pop-Location
  }
}
& (Join-Path $target 'compare.ps1')
& node (Join-Path $target 'evidence.cjs')
if($LASTEXITCODE -ne 0){throw 'Result integrity check failed.'}
& node (Join-Path $target 'evidence.cjs') --verify
if($LASTEXITCODE -ne 0){throw 'Manifest verification failed.'}
Write-Output $target
