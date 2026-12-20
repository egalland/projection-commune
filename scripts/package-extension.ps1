# Run with PowerShell 7 from any directory. Include the two ZIPs and their checksum in the release commit.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$public = Join-Path $root 'public'
$extension = Join-Path $root 'extension'
$windows = Join-Path $root 'windows'
$version = (Get-Content -Raw -LiteralPath (Join-Path $extension 'manifest.json') | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Version invalide.' }
function Write-CommuneArchive($folder, $files, $name) {
    $target = Join-Path $public $name
    $stream = [System.IO.MemoryStream]::new()
    $archive = [System.IO.Compression.ZipArchive]::new($stream, 'Create', $true)
    try {
        foreach ($file in ($files | Sort-Object)) {
            $entry = $archive.CreateEntry($file, 'Optimal')
            $entry.LastWriteTime = [DateTimeOffset]::Parse('2026-01-01T00:00:00Z')
            $body = $entry.Open()
            try {
                $path = Join-Path $folder $file
                $bytes = [System.IO.File]::ReadAllBytes($path)
                if ($file.EndsWith('.cmd')) {
                    $text = [System.IO.File]::ReadAllText($path) -replace '\r?\n', "`r`n"
                    $bytes = [System.Text.Encoding]::ASCII.GetBytes($text)
                }
                $body.Write($bytes, 0, $bytes.Length)
            }
            finally { $body.Dispose() }
        }
    } finally { $archive.Dispose() }
    [System.IO.File]::WriteAllBytes($target, $stream.ToArray())
    $stream.Dispose()
    Write-Output $target
}
$files = Get-ChildItem -LiteralPath $extension -File -Recurse | ForEach-Object {
    [System.IO.Path]::GetRelativePath($extension, $_.FullName).Replace('\','/')
}
$zip = Write-CommuneArchive $extension $files 'extension-projection-commune.zip'
Write-CommuneArchive $windows @('Activer.cmd','Desactiver.cmd','LaCommune.cs','LISEZ-MOI.txt') 'assistant-la-commune-windows.zip'
$release = [ordered]@{ version = $version; sha256 = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash }
$json = $release | ConvertTo-Json -Compress
[System.IO.File]::WriteAllText((Join-Path $public 'extension-release.json'), $json)
Write-Output $json
