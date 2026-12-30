param([string]$Folder=$PSScriptRoot)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$canvas=[Drawing.Bitmap]::new(1160,776)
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
Write-AuditLabel 24 20 'EastGenesis   ·   审批与确认按钮' 26 '#141A27' 1
Write-AuditLabel 25 64 '拒绝与允许同等呈现。只有删除和回退等危险操作使用深红色填充。红色细环表示当前键盘焦点。' 15 '#505B6B'
Write-AuditLabel 25 110 '场景' 17 '#354457' 1
Write-AuditLabel 324 110 '修复前' 17 '#354457' 1
Write-AuditLabel 744 110 '修复后' 17 '#106548' 1
$line=[Drawing.Pen]::new([Drawing.ColorTranslator]::FromHtml('#DDE2E9'),1)
function Add-ButtonRow([int]$row,[string]$a,[string]$b,[string]$key,[int]$sx,[int]$sy,[int]$cw,[int]$ch) {
 $top=146+($row*90)
 $g.DrawLine($line,24,$top,1136,$top)
 Write-AuditLabel 25 ($top+14) $a 17 '#1D293B' 1
 Write-AuditLabel 25 ($top+46) $b 14 '#4E5B6F'
 $dy=$top+[int]((88-$ch)/2)
 Add-ButtonCrop ('before/'+$key) 326 $dy $sx $sy $cw $ch
 Add-ButtonCrop ('after/'+$key) 746 $dy $sx $sy $cw $ch
}
Add-ButtonRow 0 '审批样板  ·  浅色' '三项决定统一大小、字重和底色' 'light-comfortable-sample-focus' 35 356 370 48
Add-ButtonRow 1 '审批样板  ·  深色' '查看差异是单独的只读入口' 'dark-compact-sample-focus' 35 356 370 48
Add-ButtonRow 2 '产品  ·  申请使用工具' '审批样板与现有产品保持一致' 'light-comfortable-chat-focus' 457 34 320 48
Add-ButtonRow 3 '产品  ·  查看工作区 Diff' '悬停时恢复标准按钮边框' 'light-comfortable-chat-hover' 35 240 127 37
Add-ButtonRow 4 '产品  ·  回溯检查点' '悬停时回退按钮不再出现灰边' 'light-comfortable-rewind-hover' 523 466 182 48
Add-ButtonRow 5 '产品  ·  新建计划任务' '悬停时取消按钮边框与组件一致' 'light-comfortable-routine-hover' 502 681 155 48
$g.DrawLine($line,24,686,1136,686)
Write-AuditLabel 25 710 'Chrome 离线渲染原图裁切，保留原始像素。使用示例数据，未触发真实授权或文件变更。' 14 '#516074'
Write-AuditLabel 25 739 '深浅主题和舒适、紧凑密度下共 20 组悬停样式修复，逐项实测见 after/comparison.json。' 14 '#516074'
$line.Dispose();$g.Dispose()
$canvas.Save((Join-Path $Folder 'overview.png'),[Drawing.Imaging.ImageFormat]::Png)
$canvas.Dispose()
