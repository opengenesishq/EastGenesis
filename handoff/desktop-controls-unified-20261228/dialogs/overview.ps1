param([string]$Folder=$PSScriptRoot)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$canvas=[Drawing.Bitmap]::new(1096,1670)
$g=[Drawing.Graphics]::FromImage($canvas)
$g.Clear([Drawing.Color]::White)
$g.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$line=[Drawing.Pen]::new([Drawing.ColorTranslator]::FromHtml('#DAE1EA'),1)
function Write-DialogCaption([int]$x,[int]$y,[string]$label,[int]$size=16,[string]$color='#1E2C40',[int]$bold=0) {
 $font=[Drawing.Font]::new('Microsoft YaHei UI',$size,[Drawing.FontStyle]$bold,[Drawing.GraphicsUnit]::Pixel)
 $brush=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($color))
 $g.DrawString($label,$font,$brush,$x,$y)
 $brush.Dispose()
 $font.Dispose()
}
function Add-DialogSample([string]$id,[int]$top,[int]$sourceY,[int]$height) {
 foreach ($stage in @('before','after')) {
  $sample=[Drawing.Image]::FromFile((Join-Path $Folder ($stage+'/'+$id+'.png')))
  $crop=$sample.Clone([Drawing.Rectangle]::new(0,$sourceY,$sample.Width,$height),$canvas.PixelFormat)
  $x=[int]([int]($stage -eq 'after')*384)+306+[int]((360-$sample.Width)/2)
  $g.DrawImageUnscaled($crop,$x,($top+12))
  $crop.Dispose()
  $sample.Dispose()
 }
}
function Add-DialogRow([int]$top,[string]$title,[string]$viewport,[string]$change,[string]$detail,[string]$id,[int]$sourceY,[int]$height) {
 $g.DrawLine($line,26,$top,1068,$top)
 Write-DialogCaption 26 ($top+21) $title 19 '#192437' 1
 Write-DialogCaption 26 ($top+56) $viewport 14 '#5B697A'
 Write-DialogCaption 26 ($top+96) $change 15 '#34465D'
 Write-DialogCaption 26 ($top+124) $detail 15 '#34465D'
 Add-DialogSample $id $top $sourceY $height
}
Write-DialogCaption 25 18 'EastGenesis  ·  弹窗和命令面板' 27 '#162235' 1
Write-DialogCaption 26 63 '24 组带底栏的场景中，底栏越出视口从 7 组降为 0 组。修复后，42 个底栏按钮的中心均可命中。' 16 '#43556E'
Write-DialogCaption 26 110 '窄窗口实测' 16 '#43556E' 1
Write-DialogCaption 306 110 '修复前' 17 '#43556E' 1
Write-DialogCaption 690 110 '修复后' 17 '#136849' 1
Add-DialogRow 145 '回溯检查点' '320 × 260   ·   深色，舒适' '将长文件列表放进滚动区。' '取消和回退始终留在底栏。' '320-260-dark-comfortable-zh-rewind' 0 260
Add-DialogRow 429 '通用对话框' '320 × 260   ·   深色，舒适' '长正文不再撑高整个弹窗。' '嵌套时 Esc 只关闭最上层。' '320-260-dark-comfortable-zh-dialog' 0 260
Add-DialogRow 713 '计划任务' '360 × 320   ·   深色，紧凑' '标题栏补齐关闭按钮。' '打开后仍聚焦执行方式。' '360-320-dark-compact-en-routine' 0 320
Add-DialogRow 1057 '命令面板' '360 × 520   ·   浅色，舒适' '补齐标题和关闭按钮。' '打开后可以直接搜索。' '360-520-light-comfortable-zh-palette' 52 248
Add-DialogRow 1329 '恢复中心' '360 × 520   ·   浅色，舒适' '标题栏与其他弹窗统一。' '按 Tab 可以继续进入工作区。' '360-520-light-comfortable-zh-drawer' 0 218
$g.DrawLine($line,26,1571,1068,1571)
Write-DialogCaption 26 1593 '使用 Chrome 离线渲染真实组件和模拟数据。前三行保留完整视口，后两行按相同范围裁切，所有截图等比原像素展示。' 14 '#4F6076'
Write-DialogCaption 26 1624 '焦点环为实际键盘焦点。仅验证界面与模拟回调，未执行回退、任务保存、授权或恢复。' 14 '#4F6076'
$line.Dispose()
$g.Dispose()
$canvas.Save((Join-Path $Folder 'overview.png'),[Drawing.Imaging.ImageFormat]::Png)
$canvas.Dispose()
