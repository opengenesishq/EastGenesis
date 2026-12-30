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
Invoke-CaptureTest narrow @('narrow-shell.cjs','../narrow')
foreach($theme in @('dark','light')){
  Invoke-CaptureTest "panels-$theme" @('panels.cjs',"../panels-$theme",'session',$theme)
  Invoke-CaptureTest "expanded-$theme" @('expanded-settings.cjs',"../expanded-$theme",'shell',$theme)
  Invoke-CaptureTest "settings-$theme" @('surface-audit.cjs',"../settings-$theme",'shell',$theme)
}
foreach($theme in @('light','dark')){
 Invoke-CaptureTest "$theme" @('enabled.cjs',"../$theme",'session',$theme)
}
Invoke-CaptureTest queue @('queue.cjs','../queue','session','light')
Invoke-CaptureTest routes @('routes.cjs','../routes','session','light')
Invoke-CaptureTest pilot @('pilot.cjs','../pilot','shell','light')
Invoke-CaptureTest pilot-dark @('pilot.cjs','../pilot-dark','shell','dark')
Set-Location "$root/dev"
foreach($name in @('entry-first','entry','layers-front','layers','dialogs','focus-trace','chain-360','chain-1320','preferences','controls')){
  $probe = switch ($name) {'entry-first' {'entry'} 'entry' {'entry-focused'} 'chain-360' {'user-flow'} 'chain-1320' {'user-flow'} default {$name}}
  $argv = @('dev-probe.cjs',"../$name","$probe.cjs")
  if($name.StartsWith('chain')){$argv += $name.Split('-')[1]}
  Invoke-CaptureTest $name $argv
}
