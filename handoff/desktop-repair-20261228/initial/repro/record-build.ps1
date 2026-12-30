# PowerShell 7. Replay helper for a disposable production copy. Record five original commands and three component suites.
param([Parameter(Mandatory=$true)][string]$OutputFolder)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$OutputEncoding=[Console]::OutputEncoding
$folder=[IO.Path]::GetFullPath($OutputFolder,$pwd.Path)
if(Test-Path -LiteralPath $folder){ throw 'Choose a new directory.' }
if((Split-Path -Leaf $pwd.Path) -ne 'prod'){ throw 'Use the disposable prod copy.' }
New-Item -ItemType Directory -Path $folder | Out-Null
$env:npm_config_cache=Join-Path $folder 'cache'
$env:npm_config_offline='true'
$env:npm_config_update_notifier='false'
$env:CAOGEN_REPO_ROOT=$pwd.Path
$env:CAOGEN_RUN_REAL_PROVIDER=''
$runs=@()
function Add-ReviewRun([string]$name,[string]$tool,[string[]]$arguments){
 $sw=[Diagnostics.Stopwatch]::StartNew()
 & $tool @arguments *> (Join-Path $folder "$name.log")
 $ec=$LASTEXITCODE
 $sw.Stop()
 $recordedArguments=($arguments -join ' ').Replace($folder,'<output>')
 $run=[ordered]@{name=(($tool -replace '\.cmd$','')+' '+$recordedArguments);exitCode=$ec;ms=$sw.ElapsedMilliseconds}
 $script:runs+=$run
 $script:runs | ConvertTo-Json -AsArray | Set-Content -LiteralPath (Join-Path $folder 'runs.json') -Encoding utf8
 Write-Output $run
}
Add-ReviewRun 'typecheck' 'npm.cmd' @('run','typecheck')
Add-ReviewRun 'build' 'npm.cmd' @('run','build')
foreach($name in @('eastgenesis-branding-required','simple-workspace-ui-required','desktop-notification-navigation-required')){
 Add-ReviewRun $name 'node' @("scripts/$name.mjs")
}
Add-ReviewRun 'eg-approval' 'node' @('scripts/eg-approval-required.mjs')
Add-ReviewRun 'fields' 'node' @('scripts/design-system-fields-required.mjs',(Join-Path $folder 'fields'))
Add-ReviewRun 'settings-controls' 'node' @('scripts/desktop-settings-controls-required.mjs',(Join-Path $folder 'settings-controls'))
if($runs.exitCode | Where-Object { $_ -ne 0 }){exit 1}
