# Draws build/splash.bmp: the picture the portable exe shows while it unpacks itself.
# The portable's launcher can only show a plain bitmap, so this is drawn rather than
# exported from the app. Run it again after changing the colours or wording:
#   powershell -ExecutionPolicy Bypass -File scripts/make-splash.ps1
Add-Type -AssemblyName System.Drawing

$w = 480; $h = 270
$out = Join-Path $PSScriptRoot '..\build\splash.bmp'
$bmp = New-Object System.Drawing.Bitmap $w, $h, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$g.TextRenderingHint = 'AntiAliasGridFit'

function C([string]$hex) { [System.Drawing.ColorTranslator]::FromHtml($hex) }

# background, a soft panel, and a thin accent line - the app's default look
$g.Clear((C '#171326'))
$panel = New-Object System.Drawing.SolidBrush (C '#1f1a35')
$g.FillRectangle($panel, 24, 24, $w - 48, $h - 48)
$border = New-Object System.Drawing.Pen (C '#40376a'), 1
$g.DrawRectangle($border, 24, 24, $w - 49, $h - 49)

# the icon, if there is one
$icon = Join-Path $PSScriptRoot '..\build\icon.png'
if (Test-Path $icon) {
  $img = [System.Drawing.Image]::FromFile((Resolve-Path $icon))
  $g.DrawImage($img, [int](($w - 72) / 2), 52, 72, 72)
  $img.Dispose()
}

$center = New-Object System.Drawing.StringFormat
$center.Alignment = 'Center'

# MAT in pink, NOTES in teal, as in the top bar
$title = New-Object System.Drawing.Font 'Segoe UI', 24, ([System.Drawing.FontStyle]::Bold)
$mat = 'MAT '; $notes = 'NOTES'
$wMat = $g.MeasureString($mat, $title).Width
$wNotes = $g.MeasureString($notes, $title).Width
$x = ($w - ($wMat + $wNotes + 2)) / 2
$g.DrawString($mat, $title, (New-Object System.Drawing.SolidBrush (C '#e8689f')), $x, 136)
$g.DrawString($notes, $title, (New-Object System.Drawing.SolidBrush (C '#6fcfc8')), $x + $wMat + 2, 136)

$small = New-Object System.Drawing.Font 'Segoe UI', 11
$g.DrawString('Starting up...', $small, (New-Object System.Drawing.SolidBrush (C '#a9a1c8')), (New-Object System.Drawing.RectangleF 0, 190, $w, 24), $center)

$line = New-Object System.Drawing.SolidBrush (C '#e8689f')
$g.FillRectangle($line, [int]($w / 2 - 40), 222, 80, 3)

$g.Dispose()
$bmp.Save((Join-Path (Resolve-Path (Split-Path $out)) 'splash.bmp'), [System.Drawing.Imaging.ImageFormat]::Bmp)
$bmp.Dispose()
Write-Output "wrote $out"
