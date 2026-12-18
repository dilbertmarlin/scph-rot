#requires -Version 7.0
# With -Check, compare in memory and never write to the release tree or Wiki.
param([switch]$Check, [string]$WikiPath)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$docs = Join-Path $root 'docs'
$version = (Get-Content -LiteralPath "$root/package.json" -Raw | ConvertFrom-Json).version
$repo = 'dilbertmarlin/scph-rot'
$wiki = "https://github.com/$repo/wiki"
$assets = "https://raw.githubusercontent.com/$repo/v$version"
# A stand-alone linked preview is valid Markdown even when read outside either manual.
$clip = '(?m)^\[!\[(?<alt>[^\]\r\n]+)\]\((?<poster>screenshots/[\w-]+\.(?:gif|jpg|png))\)\]\((?<movie>clips/[\w-]+\.mp4)\)(?=\r?$)'
if ($WikiPath -and !$Check) { throw 'Use -WikiPath only with -Check. Build into dist/wiki first.' }
$output = if ($WikiPath) { (Resolve-Path -LiteralPath $WikiPath).Path } else { "$root/dist/wiki" }

$readme = Get-Content -LiteralPath "$root/README.md" -Raw
$heading = '\A# SCPH-ROT \d+\.\d+\.\d+(?=\r?\n)'
if ($readme -cnotmatch $heading) { throw 'Expected the SCPH-ROT version heading in README.md.' }
$readme = $readme -creplace $heading, "# SCPH-ROT $version"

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
    $source = $source -creplace $clip, {
        "$($_.Value)`n`n[Download MP4]($($_.Groups['movie'].Value))"
    }
    $source = $source -replace '\]\(([\w-]+)\.md', "]($wiki/`$1"
    $source = $source.Replace('](screenshots/', "]($assets/docs/screenshots/")
    $source = $source.Replace('](clips/', "]($assets/docs/clips/")
    $source.Replace('](../public/', "]($assets/public/")
}

function ConvertTo-GuideSection([string]$source, [string]$page) {
    $source = $source -creplace $clip, {
        $alt = [Net.WebUtility]::HtmlEncode($_.Groups['alt'].Value)
        $poster = 'docs/' + $_.Groups['poster'].Value
        $movie = 'docs/' + $_.Groups['movie'].Value
        foreach ($file in $poster, $movie) {
            if (!(Test-Path -LiteralPath "$root/$file" -PathType Leaf)) { throw "Missing media in $page.md at $file" }
        }
        @"
<figure class="clip">
<video controls playsinline preload="none" poster="$poster" src="$movie" aria-label="$alt"></video>
<figcaption>$alt · <a href="$movie">Open MP4</a></figcaption>
</figure>
"@
    }
    $source = $source.Replace('](clips/', '](docs/clips/')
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
$onlinePages = [ordered]@{
    '_Sidebar.md' = "[v$version](https://github.com/$repo/releases/tag/v$version) · " + (ConvertTo-WikiPage $sidebar)
}
$chapters = foreach ($page in $pages) {
    $source = Get-Content -LiteralPath "$docs/$page.md" -Raw
    $onlinePages["$page.md"] = ConvertTo-WikiPage $source
    # Allow npm test to detect even text-only edits without requiring PowerShell.
    $bytes = [Text.Encoding]::UTF8.GetBytes($source.Replace("`r`n", "`n"))
    $hash = (Get-FileHash -Algorithm SHA256 -InputStream ([IO.MemoryStream]::new($bytes))).Hash.ToLowerInvariant()
    $body = ConvertTo-GuideSection $source $page
    @"
<section id="$page" data-source-sha256="$hash">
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

function Sync-GuideFile([string]$file, [string]$expected) {
    $expected = $expected.Replace("`r`n", "`n").TrimEnd("`n") + "`n"
    if (Test-Path -LiteralPath $file -PathType Leaf) {
        $current = [IO.File]::ReadAllText($file).Replace("`r`n", "`n")
        if ($current -ceq $expected) { return }
    }
    if ($Check) { throw "Missing or stale documentation at $file. Rebuild and review the differences." }
    [IO.File]::WriteAllText($file, $expected)
}

if (Test-Path -LiteralPath $output) {
    $extra = (Get-ChildItem -LiteralPath $output -File -Filter '*.md').Name |
        Where-Object { $_ -and $_ -cnotin $onlinePages.Keys }
    if ($extra) { throw "Review unexpected Wiki pages before continuing: $($extra -join ', ')" }
} elseif (!$Check) {
    [IO.Directory]::CreateDirectory($output) | Out-Null
}
Sync-GuideFile "$root/README.md" $readme
Sync-GuideFile "$root/Guide.html" $guide
foreach ($file in $onlinePages.Keys) {
    Sync-GuideFile "$output/$file" $onlinePages[$file]
}
$action = if ($Check) { 'Verified' } else { 'Prepared' }
Write-Output "$action README.md, Guide.html, $($pages.Count) Wiki pages and sidebar for v$version."
