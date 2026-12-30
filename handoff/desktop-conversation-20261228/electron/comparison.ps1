param([string]$Before = (Join-Path $PSScriptRoot 'before'), [string]$After = (Join-Path $PSScriptRoot 'after'), [string]$Destination = (Join-Path $PSScriptRoot 'home-and-enter.png'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$beforeRecord = (Get-Content -LiteralPath (Join-Path $Before 'electron-flow.json') -Raw | ConvertFrom-Json).rows[0].states.home
$afterRecord = (Get-Content -LiteralPath (Join-Path $After 'electron-flow.json') -Raw | ConvertFrom-Json).rows[0].states.home
$canvas = [System.Drawing.Bitmap]::new(1628,780)
$graphics = [System.Drawing.Graphics]::FromImage($canvas)
$graphics.Clear([System.Drawing.ColorTranslator]::FromHtml('#f2f4f7'))
$graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
function Write-FrameLabel {
  param([string]$Text, [int]$X, [int]$Y, [int]$Size=17, [string]$Color='#20252c', [bool]$Strong=$false)
  $style=if($Strong){[System.Drawing.FontStyle]::Bold}else{[System.Drawing.FontStyle]::Regular}
  $font=[System.Drawing.Font]::new('Microsoft YaHei UI',$Size,$style,[System.Drawing.GraphicsUnit]::Pixel)
  $brush=[System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml($Color))
  try{$graphics.DrawString($Text,$font,$brush,[System.Drawing.PointF]::new($X,$Y))}finally{$font.Dispose();$brush.Dispose()}
}
function Add-FrameClip {
  param([string]$Folder,[string]$Filename,[int]$X,[int]$Y,[int]$StartX,[int]$StartY,[int]$W,[int]$H)
  $image = [System.Drawing.Bitmap]::new((Join-Path $Folder $Filename))
  try{
    $clip = $image.Clone([System.Drawing.Rectangle]::new($StartX,$StartY,$W,$H),$image.PixelFormat)
    try{$graphics.DrawImageUnscaled($clip,$X,$Y)}finally{$clip.Dispose()}
  }finally{$image.Dispose()}
}
try{
  Write-FrameLabel 'EastGenesis    首页输入区' 30 22 26 '#171c24' $true
  Write-FrameLabel '1320 × 860  ·  浅色标准密度，截取相同区域' 31 65 16 '#4d5a68'
  Write-FrameLabel '未配置模型时，输入草稿并按 Enter' 860 22 26 '#171c24' $true
  Write-FrameLabel '360 × 540  ·  深色紧凑密度，完整窗口' 861 65 16 '#4d5a68'
  Write-FrameLabel "修复前    输入区高 $($beforeRecord.box.h) px" 31 116 18 '#424e5b' $true
  Write-FrameLabel "修复后    输入区高 $($afterRecord.box.h) px" 31 422 18 '#173f31' $true
  Write-FrameLabel '修复前    提示本地服务不可用' 861 116 18 '#424e5b' $true
  Write-FrameLabel '修复后    打开模型连接设置' 1237 116 18 '#173f31' $true
  Add-FrameClip $Before '1320-zh-light-comfortable-home.png' 32 156 376 278 796 234
  Add-FrameClip $After '1320-zh-light-comfortable-home.png' 32 462 376 278 796 234
  Add-FrameClip $Before '360-zh-dark-compact-enter.png' 862 156 0 0 360 540
  Add-FrameClip $After '360-zh-dark-compact-enter.png' 1238 156 0 0 360 540
  Write-FrameLabel '离线 Electron 实测，采用正式构建的渲染页和预加载脚本。模拟空账户，未调用模型、提交任务或保存连接。' 31 730 16 '#4d5a68'
  $canvas.Save($Destination,[System.Drawing.Imaging.ImageFormat]::Png)
}finally{$graphics.Dispose();$canvas.Dispose()}
