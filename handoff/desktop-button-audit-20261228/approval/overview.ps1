param([string]$Folder=$PSScriptRoot)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$canvas=[Drawing.Bitmap]::new(1060,806)
$g=[Drawing.Graphics]::FromImage($canvas)
$g.Clear([Drawing.Color]::White)
$g.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit
function Write-AuditLabel([int]$x,[int]$y,[string]$label,[int]$size=16,[string]$color='#161F2D',[int]$bold=0){
 $f=[Drawing.Font]::new('Microsoft YaHei UI',$size,[Drawing.FontStyle]$bold,[Drawing.GraphicsUnit]::Pixel)
 $brush=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($color))
 $g.DrawString($label,$f,$brush,$x,$y)
 $brush.Dispose();$f.Dispose()
}
function Add-ButtonCrop([string]$name,[int]$x,[int]$y,[int]$sourceX,[int]$sourceY,[int]$w,[int]$h) {
 $img=[Drawing.Image]::FromFile((Join-Path $Folder ($name+'.png')))
 $source=[Drawing.Rectangle]::new($sourceX,$sourceY,$w,$h)
 $crop=$img.Clone($source,$canvas.PixelFormat)
 $g.DrawImageUnscaled($crop,$x,$y)
 $crop.Dispose();$img.Dispose()
}
Write-AuditLabel 24 16 'EastGenesis   ·   审批与确认按钮对照' 26 '#141A27' 1
Write-AuditLabel 25 60 '实测截取，保留原始像素。按钮外围的红色细环表示键盘焦点，填充色表示按钮样式。' 15 '#505B6B'
Write-AuditLabel 25 106 '场景' 17 '#354457' 1
Write-AuditLabel 307 106 '浅色   ·   舒适' 17 '#354457' 1
Write-AuditLabel 677 106 '深色   ·   紧凑' 17 '#354457' 1
$line=[Drawing.Pen]::new([Drawing.ColorTranslator]::FromHtml('#DDE2E9'),1)
function Add-ButtonRow([int]$row,[string]$a,[string]$b,[string]$key,[int]$sx,[int]$sy,[int]$cw,[int]$ch) {
 $top=142+($row*85)
 $g.DrawLine($line,24,$top,1036,$top)
 Write-AuditLabel 25 ($top+13) $a 17 '#1D293B' 1
 Write-AuditLabel 25 ($top+44) $b 14 '#4E5B6F'
 $dy=$top+[int]((84-$ch)/2)
 Add-ButtonCrop ('light-comfortable-'+$key+'-focus') 310 $dy $sx $sy $cw $ch
 Add-ButtonCrop ('dark-compact-'+$key+'-focus') 680 $dy $sx $sy $cw $ch
}
Add-ButtonRow 0 '产品   ·   工具审批' '允许、限时、拒绝同等呈现' 'chat' 457 34 320 48
Add-ButtonRow 1 '产品   ·   执行计划' '两种批准动作的样式相同' 'plan' 485 410 302 48
Add-ButtonRow 2 '产品   ·   工具卡片' '查看工作区 Diff，按钮高 28 px' 'chat' 36 240 134 40
Add-ButtonRow 3 '产品   ·   回溯检查点' '取消与回退代码，危险操作深红' 'rewind' 522 466 184 50
Add-ButtonRow 4 '产品   ·   新建计划任务' '取消与保存，普通主操作品牌红' 'routine' 497 683 156 50
Add-ButtonRow 5 '开发样板   ·   审批' '拒绝使用危险色，与产品不一致' 'sample' 36 357 330 46
Add-ButtonRow 6 '开发样板   ·   删除确认' '删除与样板拒绝使用同一危险色' 'delete' 502 191 158 51
$g.DrawLine($line,24,737,1036,737)
Write-AuditLabel 25 758 '离线 Chrome 组件实测   /   相同主题与密度的逐项记录及悬停对照见 measurement.json' 14 '#516074'
$line.Dispose();$g.Dispose()
$canvas.Save((Join-Path $Folder 'overview.png'),[Drawing.Imaging.ImageFormat]::Png)
$canvas.Dispose()
