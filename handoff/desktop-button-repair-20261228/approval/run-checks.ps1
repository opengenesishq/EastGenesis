param(
 [Parameter(Mandatory=$true)][string]$Output,
 [string]$Chrome='C:/Program Files/Google/Chrome/Application/chrome.exe'
)
$ErrorActionPreference='Stop'
if (Test-Path -LiteralPath $Output) {throw 'Choose a new output directory'}
$work=[System.IO.Directory]::CreateDirectory($Output).FullName
$env:TEMP=$work
$env:TMP=$work
$env:PUPPETEER_TMP_DIR=$work
$env:EG_CHROME=$Chrome
function Invoke-ApprovalCheck([string]$File,[string[]]$Arguments,[string]$Log) {
 & node $File @Arguments | Tee-Object -FilePath (Join-Path $work $Log)
 if ($LASTEXITCODE -ne 0) {throw "Exit $LASTEXITCODE from $File"}
}
Invoke-ApprovalCheck 'scripts/eg-approval-required.mjs' @() 'callbacks.json'
Invoke-ApprovalCheck "$PSScriptRoot/measure.cjs" @("$work/after") 'measure.log'
Invoke-ApprovalCheck "$PSScriptRoot/verify.cjs" @("$work/after") 'verify.log'
Invoke-ApprovalCheck "$PSScriptRoot/compare.cjs" @("$work/after") 'compare.log'
Invoke-ApprovalCheck "$PSScriptRoot/dual-verify.cjs" @("$work/normal") 'normal.log'
Invoke-ApprovalCheck "$PSScriptRoot/dual-verify.cjs" @("$work/reverse",'--out-of-order') 'reverse.log'
Invoke-ApprovalCheck "$PSScriptRoot/narrow-verify.cjs" @("$work/narrow") 'narrow.log'
