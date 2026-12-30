$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$before=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'before/report.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$after=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'after/report.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$bitmap=[Drawing.Bitmap]::new(1330,1216)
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
$accent=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(25,97,83))
$line=[Drawing.Pen]::new([Drawing.Color]::FromArgb(222,223,227),1)
$format=[Drawing.StringFormat]::new()
$format.Alignment=[Drawing.StringAlignment]::Center
$g.DrawString('EastGenesis   关闭、新建、清空与删除按钮对照',$header,$ink,30,20)
$g.DrawString('2026-12-28  ·  中文舒适模式  ·  1320 × 820 离线 Chrome  ·  真实组件截图局部放大 2 倍  ·  同一行采用相同裁切尺寸',$font,$muted,31,63)
$g.DrawString('操作位置',$sub,$ink,31,118)
$g.DrawString('实测变化',$sub,$ink,1050,118)
$groups=@('浅色悬停','浅色键盘焦点','深色悬停')
$centers=@(258,392,550,684,842,976)
for($j=0;$j -lt 3;$j++){
  $g.DrawString($groups[$j],$sub,$ink,[Drawing.PointF]::new(($centers[2*$j]+67),99),$format)
  $g.DrawString('修前',$small,$muted,[Drawing.PointF]::new($centers[2*$j],128),$format)
  $g.DrawString('修后',$small,$accent,[Drawing.PointF]::new($centers[2*$j+1],128),$format)
}
$g.DrawLine($line,31,155,1298,155)
$rows=@(
 @('routineDelete','删除计划','危险操作','浅色对比度  1.51 → 7.16','深色对比度  1.95 → 7.21',60),
 @('browser','关闭浏览器标签','工作台标签条','23 × 22 → 28 × 28 px','12 → 15 px，聚焦用内描边',52),
 @('browserAdd','新建浏览器标签','工作台标签条','26 × 28 → 28 × 28 px','14 px 加号，悬停与关闭统一',52),
 @('draftRule','删除权限规则','设置草稿','32 × 28 → 28 × 28 px','X 改为垃圾桶，悬停颜色加深',52),
 @('settingsClear','清空搜索','设置','13 → 15 px','仅清空设置搜索框',52),
 @('conversation','关闭查找','对话','15 px，按钮 28 × 28 px','统一中性悬停和单套焦点环',52),
 @('document','移除文档','输入区草稿','15 px，按钮 28 × 28 px','移除旧焦点底色，保留文件名',52),
 @('image','移除图片','输入区草稿','15 px，按钮 28 × 28 px','与文档按钮使用同一图标',52),
 @('recovery','关闭恢复中心','抽屉','16 px，按钮 32 × 32 px','紧凑模式 28 × 28 px',52),
 @('dialog','关闭对话框','组件库样板','字符 ✕ 改为 15 px 图标','英文访问名称为 Close dialog',52)
)
$y=158
foreach($r in $rows){
  $g.DrawString($r[1],$sub,$ink,31,($y+21))
  $g.DrawString($r[2],$small,$muted,31,($y+51))
  for($j=0;$j -lt 6;$j++){
    $mode=if($j -ge 4){'zh-dark-comfortable'}else{'zh-light-comfortable'}
    $state=if($j -eq 2 -or $j -eq 3){'focus'}else{'hover'}
    if($j % 2 -eq 0){$set=$before;$run='before'}else{$set=$after;$run='after'}
    $item=$set.observations|Where-Object {$_.m -eq $mode -and $_.name -eq $r[0]}|Select-Object -First 1
    $shot=$item.$state
    if(!$shot.visible -or !$shot.hit -or !$shot.$state){throw 'Missing control'}
    $file=Join-Path $PSScriptRoot ($run+'/'+$shot.screenshot.file)
    $img=[Drawing.Bitmap]::new($file)
    $cw=[int]$r[5]
    $ch=42
    $sx=[int][Math]::Round($shot.cx-$shot.screenshot.clip.x-$cw/2)
    $sy=[int][Math]::Round($shot.cy-$shot.screenshot.clip.y-$ch/2)
    if($sx -lt 0 -or $sy -lt 0 -or $sx+$cw -gt $img.Width -or $sy+$ch -gt $img.Height){throw "Clip failed for $file"}
    $rect=[Drawing.Rectangle]::new(($centers[$j]-$cw),($y+5),(2*$cw),(2*$ch))
    $src=[Drawing.Rectangle]::new($sx,$sy,$cw,$ch)
    $g.DrawImage($img,$rect,$src,[Drawing.GraphicsUnit]::Pixel)
    $g.DrawRectangle($line,$rect)
    $img.Dispose()
  }
  $g.DrawString($r[3],$font,$ink,1050,($y+21))
  $g.DrawString($r[4],$small,$muted,1050,($y+51))
  $g.DrawLine($line,31,($y+95),1298,($y+95))
  $y+=96
}
$g.DrawString('另测设置返回、取消与 21 个目录图标。21 个图标的声明与实测已统一为 16 px、描边 1.8。',$font,$ink,31,1137)
$g.DrawString('本组只测外观、命中和焦点。另有独立按下和确认取消测试，均使用合成会话与模拟主进程。',$small,$muted,31,1171)
$bitmap.Save((Join-Path $PSScriptRoot 'comparison.png'),[Drawing.Imaging.ImageFormat]::Png)
foreach($v in @($format,$ink,$muted,$accent,$line,$font,$header,$sub,$small,$g,$bitmap)){$v.Dispose()}
