param([string]$Folder=$PSScriptRoot)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$canvas=[Drawing.Bitmap]::new(1360,1394)
$g=[Drawing.Graphics]::FromImage($canvas)
$g.Clear([Drawing.Color]::White)
$g.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$line=[Drawing.Pen]::new([Drawing.ColorTranslator]::FromHtml('#D8DFE9'),1)
function Write-FlowCaption([int]$x,[int]$y,[string]$label,[int]$size=16,[string]$color='#1E2C40',[int]$bold=0) {
 $font=[Drawing.Font]::new('Microsoft YaHei UI',$size,[Drawing.FontStyle]$bold,[Drawing.GraphicsUnit]::Pixel)
 $brush=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($color))
 $g.DrawString($label,$font,$brush,$x,$y)
 $brush.Dispose()
 $font.Dispose()
}
function Add-FlowFrame([string]$path,[int]$x,[int]$y) {
 $img=[Drawing.Image]::FromFile((Join-Path $Folder ($path+'.png')))
 $g.DrawRectangle($line,($x-1),($y-1),($img.Width+1),($img.Height+1))
 $g.DrawImageUnscaled($img,$x,$y)
 $img.Dispose()
}
Write-FlowCaption 28 20 'EastGenesis   ·   审批和外发提示' 28 '#152137' 1
Write-FlowCaption 29 67 '两组窗口均同时显示长对话、待审批请求和八行草稿。草稿含一张图片和一份受限文档。' 17 '#4D5D72'
$g.DrawLine($line,30,108,1330,108)
Write-FlowCaption 29 133 '修复前   ·   360 × 520' 17 '#40546D' 1
Write-FlowCaption 414 133 '修复后   ·   360 × 520' 17 '#17634D' 1
Add-FlowFrame 'before/360-520-light-comfortable-zh-full' 30 174
Add-FlowFrame 'after/360-520-light-comfortable-zh-full' 414 174
Write-FlowCaption 821 176 '在输入框上方看清阻止原因' 22 '#18293F' 1
Write-FlowCaption 821 222 '原来，图片占满了附件区，阻止原因藏在下方。' 17 '#42576F'
Write-FlowCaption 821 254 '现在，受限文档排在图片前，原因单独显示。' 17 '#42576F'
Write-FlowCaption 821 286 '窄窗口仍可滚动查看其他附件。' 17 '#42576F'
$g.DrawLine($line,824,343,1329,343)
Write-FlowCaption 821 368 '首次打开时完整可见的场景数' 18 '#263B53' 1
Write-FlowCaption 1062 419 '修复前' 15 '#50657D'
Write-FlowCaption 1206 419 '修复后' 15 '#17634D'
Write-FlowCaption 821 467 '外发阻止原因' 17 '#364D67'
Write-FlowCaption 1062 462 '0 / 12' 21 '#435972' 1
Write-FlowCaption 1206 462 '12 / 12' 21 '#17634D' 1
Write-FlowCaption 821 520 '首条请求的三个按钮' 17 '#364D67'
Write-FlowCaption 1062 515 '8 / 12' 21 '#435972' 1
Write-FlowCaption 1206 515 '12 / 12' 21 '#17634D' 1
$g.DrawLine($line,824,584,1329,584)
Write-FlowCaption 821 611 '审批和外发检查分别统计，部分场景重叠。' 15 '#53647A'
Write-FlowCaption 821 643 '任务运行时保留停止和保存补充要求两个入口。' 15 '#53647A'
$g.DrawLine($line,30,728,1330,728)
Write-FlowCaption 29 749 '修复前   ·   640 × 520    审批按钮被长详情挤出可视区' 17 '#40546D' 1
Write-FlowCaption 690 749 '修复后   ·   640 × 520    详情独立滚动，三个按钮同时可见' 17 '#17634D' 1
Add-FlowFrame 'before/640-520-dark-compact-en-full' 30 792
Add-FlowFrame 'after/640-520-dark-compact-en-full' 690 792
Write-FlowCaption 29 1340 'Chrome 离线渲染，保留原始像素。23 组包含 17 组主窗范围和 6 组额外短窗口。全部使用模拟数据，未授权、发送、保存或停止真实任务。' 15 '#4D6078'
$line.Dispose()
$g.Dispose()
$canvas.Save((Join-Path $Folder 'overview.png'),[Drawing.Imaging.ImageFormat]::Png)
$canvas.Dispose()
