$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$canvas = [Drawing.Bitmap]::new(1720,1272)
$g = [Drawing.Graphics]::FromImage($canvas)
$g.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.Clear([Drawing.Color]::FromArgb(245,246,248))
$ink = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(34,38,47))
$muted = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(86,95,110))
$emphasis = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(29,105,82))
$line = [Drawing.Pen]::new([Drawing.Color]::FromArgb(207,211,217),1)
$title = [Drawing.Font]::new('Microsoft YaHei UI',27,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
$subtitle = [Drawing.Font]::new('Microsoft YaHei UI',18,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
$body = [Drawing.Font]::new('Microsoft YaHei UI',16,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
$g.DrawString('EastGenesis   表单控件前后对照',$title,$ink,25,19)
$g.DrawString('2026-12-28   ·   真实组件与合成数据   ·   Chrome 离线渲染   ·   820 px 原图并列显示',$body,$muted,28,63)
$g.DrawString('修前     浅色舒适模式',$subtitle,$ink,26,107)
$g.DrawString('修后     浅色舒适模式',$subtitle,$emphasis,872,107)
$g.DrawString('修前     深色紧凑模式，键盘聚焦后缀按钮',$subtitle,$ink,26,674)
$g.DrawString('修后     深色紧凑模式，键盘聚焦后缀按钮',$subtitle,$emphasis,872,674)
foreach ($row in @(0,1)) {
  $name = @('zh-light-comfortable-desktop','en-dark-compact-focus')[$row]
  $y = @(146,714)[$row]
  foreach ($column in @(0,1)) {
    $stage = @('before','after')[$column]
    $x = @(27,873)[$column]
    $source = [Drawing.Bitmap]::new((Join-Path $PSScriptRoot "$stage/$name.png"))
    if($source.Width -ne 820 -or $source.Height -gt 486){throw 'Unexpected screenshot dimensions'}
    $g.DrawImageUnscaled($source,$x,$y)
    $g.DrawRectangle($line,$x-1,$y-1,$source.Width+1,$source.Height+1)
    $source.Dispose()
  }
}
$g.DrawString('默认标签输入框被压到 21 px，右侧开关为 40 × 22 px。',$body,$muted,26,629)
$g.DrawString('单行控件统一为 32 px，开关为 32 × 18 px，两种下拉都使用系统箭头。',$body,$muted,872,629)
$g.DrawString('输入框和后缀同时高亮，后缀按钮不能直接点击。',$body,$muted,26,1205)
$g.DrawString('单行控件高 28 px，后缀焦点环完整且可以直接点击。',$body,$muted,872,1205)
$canvas.Save((Join-Path $PSScriptRoot 'comparison.png'),[Drawing.Imaging.ImageFormat]::Png)
foreach ($item in @($title,$subtitle,$body,$line,$ink,$muted,$emphasis,$g,$canvas)) { $item.Dispose() }

