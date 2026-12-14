#requires -Version 7.0
# Build the local manual and a publishable Wiki from the same Markdown files.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$docs = Join-Path $root 'docs'
$version = (Get-Content -LiteralPath "$root/package.json" -Raw | ConvertFrom-Json).version
$repo = 'dilbertmarlin/scph-rot'
$wiki = "https://github.com/$repo/wiki"
$images = "https://raw.githubusercontent.com/$repo/v$version"
$output = "$root/dist/wiki"
[IO.Directory]::CreateDirectory($output) | Out-Null

# Home defines the reading order, the chapter links and both sidebars.
$index = Get-Content -LiteralPath "$docs/Home.md" -Raw
$pages = @('Home') + @([regex]::Matches($index, '\]\(([\w-]+)\.md\)') | ForEach-Object { $_.Groups[1].Value })
if (Compare-Object $pages (Get-ChildItem -LiteralPath $docs -Filter '*.md').BaseName -CaseSensitive) {
    throw 'List each Markdown chapter exactly once in docs/Home.md.'
}
$sidebar = @('[SCPH-ROT guide](Home.md)', '')
foreach ($line in ($index -split '\r?\n')) {
    if ($line.StartsWith('## ')) { $sidebar += @('', $line, '') }
    if ($line.StartsWith('- [')) { $sidebar += ($line -split ' — ')[0] }
}
$sidebar = $sidebar -join "`n"

function ConvertTo-WikiPage([string]$source) {
    $source = $source -replace '\]\(([\w-]+)\.md', "]($wiki/`$1"
    $source = $source.Replace('](screenshots/', "]($images/docs/screenshots/")
    $source.Replace('](../public/', "]($images/public/")
}

function ConvertTo-GuideSection([string]$source, [string]$page) {
    $source = $source.Replace('](screenshots/', '](docs/screenshots/').Replace('](../public/', '](public/')
    $source = $source -replace '\]\(([\w-]+)\.md(?:#([\w-]+))?\)', {
        $anchor = $_.Groups[1].Value
        if ($_.Groups[2].Success) { $anchor += '-' + $_.Groups[2].Value }
        "](#$anchor)"
    }
    $html = (ConvertFrom-Markdown -InputObject $source).Html
    $html = $html -replace ' id="', " id=`"$page-"
    $html.Replace('<table>', '<div class="table"><table>').Replace('</table>', '</table></div>')
}

$contents = ConvertTo-GuideSection $sidebar 'contents'
Set-Content -LiteralPath "$output/_Sidebar.md" -Value (ConvertTo-WikiPage $sidebar) -Encoding utf8NoBOM
$chapters = foreach ($page in $pages) {
    $source = Get-Content -LiteralPath "$docs/$page.md" -Raw
    $online = ConvertTo-WikiPage $source
    Set-Content -LiteralPath "$output/$page.md" -Value $online.TrimEnd() -Encoding utf8NoBOM
    $body = ConvertTo-GuideSection $source $page
    @"
<section id="$page">
$body
<a class="back" href="#contents">↑ Contents</a>
</section>
"@
}
$guide = @"
<!doctype html>
<!-- Generated from docs/*.md by scripts/build-guide.ps1 -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>SCPH-ROT $version · Illustrated guide</title>
<link rel="stylesheet" href="docs/guide.css">
</head>
<body>
<nav id="contents" aria-label="Chapters">
<div class="brand">SCPH-ROT <small>$version</small></div>
$contents
</nav>
<main>
$($chapters -join "`n")
</main>
</body>
</html>
"@
Set-Content -LiteralPath "$root/Guide.html" -Value $guide -Encoding utf8NoBOM
Write-Output "Built Guide.html and $($pages.Count) Wiki pages in dist/wiki/."
