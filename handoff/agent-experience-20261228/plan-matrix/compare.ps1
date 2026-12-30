param([string]$Candidate='accepted', [string]$Name='plan-glyphs.png')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$target=Join-Path $PSScriptRoot $Name
if(Test-Path -LiteralPath $target){throw 'Choose a fresh file name.'}
$canvas=[Drawing.Bitmap]::new(948,702)
$graphics=[Drawing.Graphics]::FromImage($canvas)
$graphics.Clear([Drawing.Color]::FromArgb(245,246,248))
$graphics.InterpolationMode=[Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
$graphics.PixelOffsetMode=[Drawing.Drawing2D.PixelOffsetMode]::Half
$graphics.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$font=[Drawing.Font]::new('Microsoft YaHei UI',17,[Drawing.FontStyle]::Bold)
$note=[Drawing.Font]::new('Microsoft YaHei UI',13)
$ink=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(22,25,31))
$gray=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(70,79,93))
$panels=@(
 [PSCustomObject]@{Folder='run3';Label='修复前';Hint='注意 Approve 和 only 中的字母 p、y 下沿';Top=0}
 [PSCustomObject]@{Folder=$Candidate;Label='修复后';Hint='相同尺寸，字母下沿和两侧完整';Top=332}
)
try{
  foreach($panel in $panels){
    $source=[Drawing.Bitmap]::new((Join-Path $PSScriptRoot ($panel.Folder+'/en-dark-compact-shared.png')))
    try{
      $graphics.DrawString($panel.Label,$font,$ink,22,$panel.Top+14)
      $graphics.DrawString($panel.Hint,$note,$gray,130,$panel.Top+18)
      $rect=[Drawing.Rectangle]::new(20,($panel.Top+55),908,268)
      $graphics.DrawImage($source,$rect,122,327,227,67,[Drawing.GraphicsUnit]::Pixel)
    } finally {$source.Dispose()}
  }
  $graphics.DrawString('同一计划，360 × 780 视口。原始截图局部放大 4 倍，保留像素边缘。',$note,$gray,20,665)
  $canvas.Save($target,[Drawing.Imaging.ImageFormat]::Png)
}finally{
  $ink.Dispose()
  $gray.Dispose()
  $font.Dispose()
  $note.Dispose()
  $graphics.Dispose()
  $canvas.Dispose()
}
