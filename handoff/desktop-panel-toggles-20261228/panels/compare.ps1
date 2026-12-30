$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$bitmap=[Drawing.Bitmap]::new(1180,670)
$g=[Drawing.Graphics]::FromImage($bitmap)
$g.Clear([Drawing.Color]::FromArgb(249,249,250))
$g.InterpolationMode=[Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
$g.PixelOffsetMode=[Drawing.Drawing2D.PixelOffsetMode]::Half
$g.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$font=[Drawing.Font]::new('Microsoft YaHei UI',15,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
$header=[Drawing.Font]::new('Microsoft YaHei UI',24,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
$sub=[Drawing.Font]::new('Microsoft YaHei UI',17,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
$ink=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(32,32,38))
$muted=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(83,88,98))
$line=[Drawing.Pen]::new([Drawing.Color]::FromArgb(222,223,227),1)
$g.DrawString('EastGenesis   面板开关对照',$header,$ink,34,26)
$g.DrawString('实测截图局部放大 3 倍   ·   六处开关均为相同静止态   ·   无鼠标悬停或键盘焦点',$font,$muted,35,71)
$names=@('左栏收起','窄窗打开','顶栏右侧','顶栏底部','右栏收起','终端收起')
$keys=@('left-open','drawer-open','side-on','dock-on','side-close','dock-close')
$format=[Drawing.StringFormat]::new()
$format.Alignment=[Drawing.StringAlignment]::Center
for($i=0;$i -lt 6;$i++){$g.DrawString($names[$i],$sub,$ink,[Drawing.PointF]::new((223+167*$i),117),$format)}
$g.DrawLine($line,36,154,1144,154)
$y=182
foreach($run in @('before','after')){
 $data=Get-Content -LiteralPath (Join-Path $PSScriptRoot "$run/report.json") -Raw -Encoding UTF8|ConvertFrom-Json
 $label=if($run -eq 'before'){'修前'}else{'修后'}
 $g.DrawString($label,$sub,$ink,39,($y+31))
 $g.DrawString('舒适模式',$font,$muted,39,($y+62))
 for($i=0;$i -lt 6;$i++){
   $sample=$data.observations|Where-Object {$_.m -eq 'light-comfortable-zh' -and $_.label -eq $keys[$i]}|Select-Object -First 1
   $meta=$sample.base
   $mode=if($i -eq 1){'narrow'}else{'wide-both-plain'}
   $still=$data.still | Where-Object { $_.file -eq "light-comfortable-zh-$mode" } | Select-Object -First 1
   $meta=$still.items | Where-Object { $_.selector -eq $sample.base.selector } | Select-Object -First 1
   if(!$meta -or $meta.hover -or $meta.focused -or $meta.focus){throw "Invalid idle sample for $mode"}
   $img=[Drawing.Bitmap]::new((Join-Path $PSScriptRoot "$run/light-comfortable-zh-$mode.png"))
   $g.FillRectangle([Drawing.Brushes]::White,(160+167*$i),$y,126,126)
   $half=if($i -eq 0){21}else{18}
   $rect=[Drawing.Rectangle]::new((223+167*$i-3*$half),($y+63-3*$half),(6*$half),(6*$half))
   $src=[Drawing.Rectangle]::new(([int]$meta.cx-$half),([int]$meta.cy-$half),(2*$half),(2*$half))
   $g.DrawImage($img,$rect,$src,[Drawing.GraphicsUnit]::Pixel)
   $img.Dispose()
   $g.DrawRectangle($line,(160+167*$i),$y,126,126)
   $g.DrawString("图标 $($meta.iw) px",$font,$ink,[Drawing.PointF]::new((223+167*$i),($y+137)),$format)
   $g.DrawString("描边 $($meta.stroke)  ·  $($meta.width) px",$font,$muted,[Drawing.PointF]::new((223+167*$i),($y+163)),$format)
 }
 $g.DrawLine($line,36,($y+203),1144,($y+203))
 $y+=226
}
$g.DrawString('修后顶部控件中心统一在距窗口上沿 24 px 处。舒适模式点击范围 32 × 32 px，紧凑模式 28 × 28 px。',$font,$muted,36,628)
$bitmap.Save((Join-Path $PSScriptRoot 'comparison.png'),[Drawing.Imaging.ImageFormat]::Png)
$format.Dispose()
$ink.Dispose()
$muted.Dispose()
$line.Dispose()
$font.Dispose()
$header.Dispose()
$sub.Dispose()
$g.Dispose()
$bitmap.Dispose()

