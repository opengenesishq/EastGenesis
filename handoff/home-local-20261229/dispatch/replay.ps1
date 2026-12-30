param([string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath 'scripts/local-plan-dispatch-required.cjs')) {
  throw '请从仓库根目录运行。'
}
if (-not $OutputDirectory) {
  $OutputDirectory = Join-Path $PSScriptRoot ('rerun-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
}
New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
function Invoke-LocalPlanEvidence([string]$Name, [string[]]$Arguments) {
  & node @Arguments | Tee-Object -FilePath (Join-Path $OutputDirectory $Name)
  if ($LASTEXITCODE -ne 0) { throw "$Name failed" }
}
Invoke-LocalPlanEvidence 'dispatch.json' @('--import','tsx','scripts/local-plan-dispatch-required.cjs')
Invoke-LocalPlanEvidence 'proof.json' @('--import','tsx',(Join-Path $PSScriptRoot 'proof.cjs'))
Invoke-LocalPlanEvidence 'review.json' @((Join-Path $PSScriptRoot 'review.cjs'))
Invoke-LocalPlanEvidence 'first-binding.json' @('--import','tsx','scripts/local-plan-first-binding-required.cjs')
Invoke-LocalPlanEvidence 'local-plan-egress.log' @('scripts/local-plan-egress-required.cjs')
Invoke-LocalPlanEvidence 'model-handoff.log' @('scripts/session-model-handoff-required.mjs')
Invoke-LocalPlanEvidence 'automatic-task-plan.log' @('--import','tsx','scripts/automatic-task-plan-required.ts')
# Only redirect report destinations. Keep the original baseline files intact.
$reportDirectory = ConvertTo-Json -InputObject $OutputDirectory -Compress
foreach ($suite in 'local-plan-session','mission-execution-source') {
  $source = Get-Content -LiteralPath "scripts/$suite-required.mjs" -Raw -Encoding UTF8
  $line = "path.join(repoRoot, 'test-results', '$suite', 'latest.json')"
  if (-not $source.Contains($line)) { throw "$suite report definition changed" }
  $source.Replace($line, "path.resolve($reportDirectory, '$suite.json')") | node --input-type=module
  if ($LASTEXITCODE -ne 0) { throw "$suite failed" }
}
Write-Output $OutputDirectory
