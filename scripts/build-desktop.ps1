# Build the small Windows GUI launcher using the OS .NET Framework compiler.
# Rebuild and commit SCPH-ROT.exe when Desktop.cs or its icon changes.
param([string]$OutputPath)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (!$OutputPath) { $OutputPath = Join-Path $root 'SCPH-ROT.exe' }
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $csc)) { throw 'Build on Windows x64 with .NET Framework 4.8.' }

# Render the eight flat polygons from public/rot-mark.svg as a Windows icon.
Add-Type -AssemblyName System.Drawing
$icon = Join-Path ([IO.Path]::GetTempPath()) ('scph-' + [guid]::NewGuid() + '.ico')
$bitmap = [Drawing.Bitmap]::new(128,128)
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$png = [IO.MemoryStream]::new()
try {
    $graphics.SmoothingMode = 'AntiAlias'
    $graphics.ScaleTransform((128/44), (128/44))
    function Paint-MarkPolygon([string]$colour, [int[]]$coords) {
        $brush = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($colour))
        try {
            [Drawing.Point[]]$points = for ($i = 0; $i -lt $coords.Length; $i += 2) {
                [Drawing.Point]::new($coords[$i], $coords[$i+1])
            }
            $graphics.FillPolygon($brush, $points)
        } finally { $brush.Dispose() }
    }
    Paint-MarkPolygon '#ff4667' (24,1,43,12,35,17,16,6)
    Paint-MarkPolygon '#ff9a87' (24,1,24,11,16,6)
    Paint-MarkPolygon '#ffdf44' (13,8,32,19,24,24,5,13)
    Paint-MarkPolygon '#fff6a1' (13,8,13,18,5,13)
    Paint-MarkPolygon '#27e5c8' (5,16,21,26,21,42,5,32)
    Paint-MarkPolygon '#159aa7' (5,16,5,32,13,27)
    Paint-MarkPolygon '#739bff' (24,27,43,15,43,31,24,43)
    Paint-MarkPolygon '#3559ea' (24,43,24,27,33,32)
    $bitmap.Save($png, [Drawing.Imaging.ImageFormat]::Png)
    $writer = [IO.BinaryWriter]::new([IO.File]::Create($icon))
    try {
        $writer.Write([byte[]](0,0,1,0,1,0,128,128,0,0,1,0,32,0))
        $writer.Write([int]$png.Length)
        $writer.Write([int]22)
        $writer.Write($png.ToArray())
    } finally { $writer.Dispose() }
    & $csc /nologo /target:winexe /platform:x64 /optimize+ "/out:$OutputPath" "/win32icon:$icon" `
        /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.IO.Compression.FileSystem.dll `
        (Join-Path $PSScriptRoot 'Desktop.cs')
    if ($LASTEXITCODE) { throw 'SCPH-ROT.exe compilation failed.' }
    Write-Output "Built $OutputPath"
} finally {
    $graphics.Dispose()
    $bitmap.Dispose()
    $png.Dispose()
    if (Test-Path -LiteralPath $icon) { Remove-Item -LiteralPath $icon }
}
