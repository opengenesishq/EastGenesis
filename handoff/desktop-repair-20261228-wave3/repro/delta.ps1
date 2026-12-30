$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Set-Location "$root/prod"
function Invoke-CaptureTest([string]$key, [string[]]$options) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  & node @options *> "../$key.log"
  $rc = $LASTEXITCODE
  Add-Content "$root/run-steps.log" "$key $rc $([Math]::Round($sw.Elapsed.TotalSeconds))"
}
Set-Location "$root/prod"
Invoke-CaptureTest production @('production.cjs','../production')
Invoke-CaptureTest keys @('keyboard-production.cjs','../keys')
Invoke-CaptureTest panels-light @('panels.cjs','../panels-light','session','light')
Invoke-CaptureTest light @('enabled.cjs','../light','session','light')
Set-Location "$root/dev"
foreach($name in @('dialogs','layers-front','chain-360','chain-1320')){
  $probe = switch ($name) {'entry-first' {'entry'} 'entry' {'entry-focused'} 'chain-360' {'user-flow'} 'chain-1320' {'user-flow'} default {$name}}
  $argv = @('dev-probe.cjs',"../$name","$probe.cjs")
  if($name.StartsWith('chain')){$argv += $name.Split('-')[1]}
  Invoke-CaptureTest $name $argv
}
