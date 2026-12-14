param([ValidateSet('chrome', 'firefox')][string]$Browser = 'chrome')
$ErrorActionPreference = 'Stop'
$workspace = Split-Path -Parent $PSScriptRoot
$sourceName = if ($Browser -eq 'firefox') { 'dist-firefox-release' } else { 'dist-release' }
$source = Join-Path $workspace "src/extension/$sourceName"
$manifest = Get-Content -LiteralPath (Join-Path $source 'manifest.json') -Raw | ConvertFrom-Json
if ($manifest.manifest_version -ne 3) { throw 'Expected Manifest V3' }
if (@($manifest.host_permissions).Count -ne 1 -or $manifest.host_permissions[0] -ne 'https://www.bookmarx.cc/*') { throw 'Non-production host permissions' }
if (@($manifest.web_accessible_resources).Count -ne 0) { throw 'Unexpected web-accessible resources' }
if ($manifest.oauth2) { throw 'Unexpected legacy OAuth configuration' }
$allowed = @('manifest.json', 'assets/notification.png', 'assets/fonts/fraunces-italic.ttf', 'assets/fonts/fraunces-OFL.txt', 'assets/fonts/fraunces.ttf', 'assets/fonts/outfit-OFL.txt', 'assets/fonts/outfit.ttf', 'assets/icons/icon-16.png', 'assets/icons/icon-32.png', 'assets/icons/icon-48.png', 'assets/icons/icon-128.png', 'assets/icons/icon.svg', 'background/index.js', 'pages/master-collection.html', 'pages/master-collection.js', 'pages/styles.css', 'popup/index.html', 'popup/index.js', 'popup/styles.css')
$files = @(Get-ChildItem -LiteralPath $source -Recurse -File)
if ($files.Count -ne $allowed.Count) { throw 'Unexpected release file count' }
foreach ($file in $files) {
    $relative = $file.FullName.Substring($source.Length + 1).Replace('\', '/')
    if ($relative -notin $allowed) { throw "Unexpected release file: $relative" }
    if ($file.Extension -in @('.js', '.html', '.json', '.css', '.svg', '.txt')) {
        $content = Get-Content -LiteralPath $file.FullName -Raw
        if ($content -match '-----BEGIN [^-]*PRIVATE KEY-----|https?://(?:localhost|127\.0\.0\.1)(?=[:/])|https?://bookmarx\.cc(?=[:/])') { throw "Non-release content: $relative" }
    }
}
if ((Get-Content -LiteralPath (Join-Path $source 'popup/index.html') -Raw) -match 'id="debugToggle"') { throw 'Development controls still present' }
foreach ($size in @(16, 32, 48, 128)) {
    $bytes = [IO.File]::ReadAllBytes((Join-Path $source "assets/icons/icon-$size.png"))
    $width = $bytes[16] * 16777216 + $bytes[17] * 65536 + $bytes[18] * 256 + $bytes[19]
    $height = $bytes[20] * 16777216 + $bytes[21] * 65536 + $bytes[22] * 256 + $bytes[23]
    if ($width -ne $size -or $height -ne $size) { throw "Incorrect icon dimensions: $size" }
}
$destination = Join-Path $workspace 'release'
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$zip = Join-Path $destination "bookmarx-$Browser-$($manifest.version).zip"
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip }
# The store assigns its own ID and rejects uploads whose manifest has a "key" field.
# The key stays in the build folder (it pins the ID for unpacked testing) and is stripped only from the upload copy.
$staging = Join-Path ([IO.Path]::GetTempPath()) "bookmarx-package-$Browser-$([Guid]::NewGuid().ToString('N'))"
Copy-Item -LiteralPath $source -Destination $staging -Recurse
$stagedManifestPath = Join-Path $staging 'manifest.json'
$manifestText = Get-Content -LiteralPath $stagedManifestPath -Raw
$manifestText = [regex]::Replace($manifestText, '(?m)^[ \t]*"key"[ \t]*:[ \t]*"[^"]*",[ \t]*\r?\n', '')
[IO.File]::WriteAllText($stagedManifestPath, $manifestText, (New-Object Text.UTF8Encoding($false)))
$stagedManifest = $manifestText | ConvertFrom-Json
if ($stagedManifest.PSObject.Properties.Name -contains 'key') { throw 'Manifest key could not be removed from the upload copy' }
if ($stagedManifest.version -ne $manifest.version -or $stagedManifest.name -ne $manifest.name) { throw 'Upload manifest changed beyond the key removal' }
$source = $staging
[IO.Compression.ZipFile]::CreateFromDirectory($source, $zip)
$archive = [IO.Compression.ZipFile]::OpenRead($zip)
try {
    $entries = @($archive.Entries | Where-Object { $_.Name })
    if ($entries.Count -ne $allowed.Count) { throw 'Incorrect archive file count' }
    foreach ($entry in $entries) {
        $relative = $entry.FullName.Replace('\', '/')
        if ($relative -notin $allowed) { throw "Unexpected archive entry: $relative" }
        $stream = $entry.Open()
        $sha = [Security.Cryptography.SHA256]::Create()
        try { $hash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
        finally { $stream.Dispose(); $sha.Dispose() }
        if ($hash -ne (Get-FileHash -LiteralPath (Join-Path $source $relative) -Algorithm SHA256).Hash) { throw "Archive mismatch: $relative" }
    }
} finally { $archive.Dispose(); Remove-Item -LiteralPath $staging -Recurse -Force }
$result = [ordered]@{ file = (Split-Path $zip -Leaf); version = $manifest.version; files = $files.Count; sha256 = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash; createdUtc = [DateTime]::UtcNow.ToString('o') }
$result | ConvertTo-Json | Set-Content -LiteralPath "$zip.json" -Encoding UTF8
$result | ConvertTo-Json
