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
foreach($theme in @('dark','light')){
  Invoke-CaptureTest "expanded-$theme" @('expanded-settings.cjs',"../expanded-$theme",'shell',$theme)
  Invoke-CaptureTest "settings-$theme" @('surface-audit.cjs',"../settings-$theme",'shell',$theme)
}
