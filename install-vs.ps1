$ErrorActionPreference = 'Stop'
Write-Host '运行 VS Build Tools 静默安装 (C++ 桌面工作负载)...'
$params = @(
  '--quiet',
  '--wait',
  '--norestart',
  '--nocache',
  '--installPath', 'C:\Program Files\Microsoft Visual Studio\2022\BuildTools',
  '--add', 'Microsoft.VisualStudio.Workload.NativeDesktop',
  '--includeRecommended'
)
$proc = Start-Process -FilePath 'C:\vsbt.exe' -ArgumentList $params -Wait -PassThru
Write-Host "exit code: $($proc.ExitCode)"
