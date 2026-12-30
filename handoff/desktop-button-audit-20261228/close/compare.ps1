$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$data=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'controls/report.json') -Raw -Encoding UTF8|ConvertFrom-Json
$bitmap=[Drawing.Bitmap]::new(1392,1288)
$g=[Drawing.Graphics]::FromImage($bitmap)
$g.Clear([Drawing.Color]::FromArgb(249,249,250))
$g.InterpolationMode=[Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
$g.PixelOffsetMode=[Drawing.Drawing2D.PixelOffsetMode]::Half
$g.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$font=[Drawing.Font]::new('Microsoft YaHei UI',16,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
$header=[Drawing.Font]::new('Microsoft YaHei UI',25,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
$sub=[Drawing.Font]::new('Microsoft YaHei UI',17,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
$small=[Drawing.Font]::new('Microsoft YaHei UI',14,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
$ink=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(32,32,38))
$muted=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(83,88,98))
$danger=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(157,38,35))
$line=[Drawing.Pen]::new([Drawing.Color]::FromArgb(222,223,227),1)
$format=[Drawing.StringFormat]::new()
$format.Alignment=[Drawing.StringAlignment]::Center
$g.DrawString('EastGenesis   关闭、清空、取消与删除',$header,$ink,30,20)
$g.DrawString('审查基线  ·  2026-12-28  ·  中文舒适模式  ·  1320 × 820 离线 Chrome  ·  局部原图放大 2 倍  ·  未点击被测按钮',$font,$muted,31,64)
$g.DrawString('操作位置',$sub,$ink,31,113)
$g.DrawString('按钮 / 图标',$sub,$ink,209,113)
$g.DrawString('实测与语义',$sub,$ink,1119,113)
$cols=@('浅色静止','浅色悬停','浅色聚焦','深色悬停')
$centers=@(442,630,818,1006)
$states=@('base','hover','focus','hover')
for($j=0;$j -lt 4;$j++){$g.DrawString($cols[$j],$sub,$ink,[Drawing.PointF]::new($centers[$j],113),$format)}
$g.DrawLine($line,31,148,1361,148)
$rows=@(
 @('routineDelete','删除计划','危险操作','文字按钮','悬停对比度仅 1.51 / 1.95','保留删除前确认',58),
 @('browser','关闭浏览器标签','工作台组件单独挂载','12 px','四组均无悬停变化','实测点击区只有 23 × 22',54),
 @('draftRule','删除权限规则','设置 · 本地草稿','14 px','四组均无悬停变化','需保存后才生效',54),
 @('conversation','关闭查找','对话','15 px','悬停浅红底','仅关闭查找条',52),
 @('settingsClear','清空搜索','设置','13 px','同一尺寸的 X 图标偏小','清空后焦点回搜索框',52),
 @('document','移除文档','输入区草稿','15 px','名称含文件名','仅从草稿移除',52),
 @('image','移除图片','输入区草稿','15 px','名称含文件名','仅从草稿移除',52),
 @('recovery','关闭恢复中心','抽屉','16 px','紧凑模式为 28 × 28','保留忙碌禁用',52),
 @('dialog','关闭对话框','仅组件样板','字符 ✕','使用文字字形','英文环境仍标为中文',52),
 @('settingsBack','返回应用','设置','16 px','箭头和文字','如有未保存内容会确认',90),
 @('settingsCancel','取消','设置','文字按钮','放弃草稿并关闭','保留文字按钮',76)
)
$y=151
foreach($r in $rows){
 $sample=$data.observations|Where-Object {$_.m -eq 'zh-light-comfortable' -and $_.name -eq $r[0]}|Select-Object -First 1
 $meta=$sample.base
 $g.DrawString($r[1],$sub,$ink,31,($y+21))
 $g.DrawString($r[2],$small,$muted,31,($y+51))
 $g.DrawString("$([Math]::Round($meta.width)) × $([Math]::Round($meta.height)) px",$font,$ink,209,($y+21))
 $g.DrawString($r[3],$small,$muted,209,($y+51))
 for($j=0;$j -lt 4;$j++){
   $mode=if($j -eq 3){'zh-dark-comfortable'}else{'zh-light-comfortable'}
   $item=$data.observations|Where-Object {$_.m -eq $mode -and $_.name -eq $r[0]}|Select-Object -First 1
   $shot=$item.($states[$j])
   if(!$shot.visible -or !$shot.hit){throw 'Missing control'}
   $file=Join-Path $PSScriptRoot ('controls/'+$shot.screenshot.file)
   $img=[Drawing.Bitmap]::new($file)
   $cw=[int]$r[6]
   $ch=42
   $sx=if($r[0] -eq 'settingsBack'){15}else{[int][Math]::Round($shot.cx-$shot.screenshot.clip.x-$cw/2)}
   $sy=[int][Math]::Round($shot.cy-$shot.screenshot.clip.y-$ch/2)
   if($sx -lt 0 -or $sy -lt 0 -or $sx+$cw -gt $img.Width -or $sy+$ch -gt $img.Height){throw "Clip failed for $file"}
   $rect=[Drawing.Rectangle]::new(($centers[$j]-$cw),($y+5),(2*$cw),(2*$ch))
   $src=[Drawing.Rectangle]::new($sx,$sy,$cw,$ch)
   $g.DrawImage($img,$rect,$src,[Drawing.GraphicsUnit]::Pixel)
   $g.DrawRectangle($line,$rect)
   $img.Dispose()
 }
 $brush=if($r[0] -in @('routineDelete','browser','draftRule')){$danger}else{$ink}
 $g.DrawString($r[4],$font,$brush,1119,($y+21))
 $g.DrawString($r[5],$small,$muted,1119,($y+51))
 $g.DrawLine($line,31,($y+95),1361,($y+95))
 $y+=96
}
$g.DrawString('对比度采用悬停稳定后的文字及实际按钮底色。返回应用仅展示含图标和文字的局部。页面行为由源码核对，完整截图与测量值见同目录。',$small,$muted,31,1231)
$bitmap.Save((Join-Path $PSScriptRoot 'comparison.png'),[Drawing.Imaging.ImageFormat]::Png)
foreach($v in @($format,$ink,$muted,$danger,$line,$font,$header,$sub,$small,$g,$bitmap)){$v.Dispose()}
