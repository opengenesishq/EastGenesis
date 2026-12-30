param([string]$Name='tool-card-width.png')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$target=Join-Path $PSScriptRoot $Name
if(Test-Path -LiteralPath $target){throw 'Choose a fresh output name.'}
$canvas=[Drawing.Bitmap]::new(748,512)
$g=[Drawing.Graphics]::FromImage($canvas)
$g.Clear([Drawing.Color]::FromArgb(244,246,249))
$g.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$title=[Drawing.Font]::new('Microsoft YaHei UI',17,[Drawing.FontStyle]::Bold)
$sub=[Drawing.Font]::new('Microsoft YaHei UI',12)
$ink=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(24,32,44))
$dim=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(70,81,99))
try{
 $g.DrawString('展开工具卡，核对完整文件路径',$title,$ink,18,10)
 foreach($col in @(
    [PSCustomObject]@{X=20;Dir='switch-2';Caption='修复前　连续文件名被右侧边缘裁切'}
    [PSCustomObject]@{X=384;Dir='switch-accepted';Caption='修复后　文件名在卡片内换行'}
  )){
   $g.DrawString($col.Caption,$sub,$dim,$col.X-2,53)
   $inputImage=[Drawing.Bitmap]::new((Join-Path $PSScriptRoot ($col.Dir+'/compact-zh-body.png')))
   try{
     $rect=[Drawing.Rectangle]::new($col.X,86,344,366)
     $g.DrawImage($inputImage,$rect,0,56,344,366,[Drawing.GraphicsUnit]::Pixel)
   }finally{$inputImage.Dispose()}
 }
 $g.DrawString('视口 344 × 580，截取同一位置。路径中含 182 个连续英文字母。',$sub,$dim,18,469)
 $canvas.Save($target,[Drawing.Imaging.ImageFormat]::Png)
}finally{
 $title.Dispose()
 $sub.Dispose()
 $ink.Dispose()
 $dim.Dispose()
 $g.Dispose()
 $canvas.Dispose()
}
