param([string]$After='verified',[string]$Name='plan-approval-space.png')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$target=Join-Path $PSScriptRoot $Name
if(Test-Path -LiteralPath $target){throw 'Choose a fresh output filename.'}
$rows = @(
  [PSCustomObject]@{Folder='before';Label='修复前';Left=20}
  [PSCustomObject]@{Folder=$After;Label='修复后';Left=400}
)
$canvas=[Drawing.Bitmap]::new(780,662)
$g=[Drawing.Graphics]::FromImage($canvas)
$g.Clear([Drawing.Color]::FromArgb(244,246,249))
$g.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$title=[Drawing.Font]::new('Microsoft YaHei UI',17,[Drawing.FontStyle]::Bold)
$sub=[Drawing.Font]::new('Microsoft YaHei UI',12)
$ink=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(24,32,44))
$dim=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(70,81,99))
try{
  $g.DrawString('工具等待授权时，还能看见对话吗？',$title,$ink,17,12)
  foreach($row in $rows){
    $base=Join-Path $PSScriptRoot $row.Folder
    $report=Get-Content -LiteralPath (Join-Path $base 'report.json') -Raw -Encoding UTF8|ConvertFrom-Json
    $sample=$report.cases|Where-Object {$_.id -eq 'zh-360-520'}
    $g.DrawString(('{0}　消息区高度 {1} px' -f $row.Label,$sample.approval.chat),$sub,$dim,$row.Left-2,55)
    $source=[Drawing.Bitmap]::new((Join-Path $base 'zh-360-520-approval.png'))
    try{
      if($source.Width -ne 360 -or $source.Height -ne 520){throw 'Unexpected screenshot dimensions.'}
      $g.DrawImageUnscaled($source,$row.Left,88)
    }finally{$source.Dispose()}
  }
  $g.DrawString('360 × 520　相同测试场景，90 条对话、10 步计划、16 行草稿和 1 张工具授权卡。',$sub,$dim,18,622)
  $canvas.Save($target,[Drawing.Imaging.ImageFormat]::Png)
}finally{
  $title.Dispose()
  $sub.Dispose()
  $ink.Dispose()
  $dim.Dispose()
  $g.Dispose()
  $canvas.Dispose()
}
