param([string]$OutputPath = 'dist\RodaSom-portable.zip', [switch]$AtualizarDependencias)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$buildRoot = Join-Path $root '.portable-build'
$stage = Join-Path $buildRoot ([guid]::NewGuid().ToString('N'))
$output = [IO.Path]::GetFullPath((Join-Path $root $OutputPath))
if (-not $output.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'O arquivo de saída precisa ficar dentro do projeto.' }
if (Test-Path -LiteralPath $output) { throw "O pacote já existe: $output" }

$pythonVersion = '3.13.17'
$denoVersion = '2.9.9'
$wheelhouse = Join-Path $root 'packaging\wheelhouse-win-amd64-py313'
New-Item -ItemType Directory -Path $buildRoot, $wheelhouse -Force | Out-Null
New-Item -ItemType Directory -Path $stage | Out-Null

function Get-BuildFile([string]$Uri, [string]$Path, [long]$MinimumBytes) {
    if (-not (Test-Path -LiteralPath $Path) -or (Get-Item -LiteralPath $Path).Length -lt $MinimumBytes) {
        Invoke-WebRequest -UseBasicParsing -Uri $Uri -OutFile $Path
    }
    if ((Get-Item -LiteralPath $Path).Length -lt $MinimumBytes) { throw "Download incompleto: $Uri" }
}

$files = @('app.py', 'check_dependencies.py', 'iniciar-fila.cmd', 'requirements.txt', 'README.md', 'LICENSE')
foreach ($file in $files) { Copy-Item -LiteralPath (Join-Path $root $file) -Destination $stage }
foreach ($directory in @('config', 'docs', 'scripts', 'src', 'static')) { Copy-Item -LiteralPath (Join-Path $root $directory) -Destination $stage -Recurse }
New-Item -ItemType Directory -Path (Join-Path $stage 'data') -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $root 'data\config_history.json') -Destination (Join-Path $stage 'data\config_history.json')

$runtime = Join-Path $stage 'runtime'
$runtimePython = Join-Path $runtime 'python'
$runtimeDeno = Join-Path $runtime 'deno'
$python = Join-Path $runtimePython 'python.exe'
$existingPython = Join-Path $root 'runtime\python\python.exe'
$existingDeno = Join-Path $root 'runtime\deno\deno.exe'
if ((Test-Path -LiteralPath $existingPython) -and (Test-Path -LiteralPath $existingDeno)) {
    Copy-Item -LiteralPath (Join-Path $root 'runtime\python') -Destination $runtime -Recurse
    Copy-Item -LiteralPath (Join-Path $root 'runtime\deno') -Destination $runtime -Recurse
    $python = Join-Path $runtimePython 'python.exe'
} else {
    New-Item -ItemType Directory -Path $runtimePython, $runtimeDeno | Out-Null
    $pythonZip = Join-Path $buildRoot 'python-embed.zip'
    $denoZip = Join-Path $buildRoot 'deno.zip'
    $getPip = Join-Path $buildRoot 'get-pip.py'
    Get-BuildFile "https://www.python.org/ftp/python/$pythonVersion/python-$pythonVersion-embed-amd64.zip" $pythonZip 10000000
    Get-BuildFile 'https://bootstrap.pypa.io/get-pip.py' $getPip 500000
    Get-BuildFile "https://github.com/denoland/deno/releases/download/v$denoVersion/deno-x86_64-pc-windows-msvc.zip" $denoZip 1000000
    Expand-Archive -LiteralPath $pythonZip -DestinationPath $runtimePython
    Expand-Archive -LiteralPath $denoZip -DestinationPath $runtimeDeno
    $pth = Join-Path $runtimePython 'python313._pth'
    $pthLines = @(Get-Content -LiteralPath $pth)
    if ($pthLines -notcontains 'Lib\site-packages') { $pthLines += 'Lib\site-packages' }
    $pthLines = @($pthLines | ForEach-Object { if ($_ -eq '#import site') { 'import site' } else { $_ } })
    Set-Content -LiteralPath $pth -Value $pthLines -Encoding ASCII
    if (-not (Test-Path -LiteralPath (Join-Path $runtimePython 'Lib\site-packages\pip'))) {
        if (Get-ChildItem -LiteralPath $wheelhouse -Filter 'pip-*.whl' -File) {
            & $python $getPip --no-index --find-links $wheelhouse --no-warn-script-location
        } else {
            & $python $getPip --no-warn-script-location
        }
        if ($LASTEXITCODE -ne 0) { throw 'Falha ao preparar o pip no Python portátil.' }
    }
}
if ($AtualizarDependencias -or -not (Get-ChildItem -LiteralPath $wheelhouse -Filter '*.whl' -File)) {
    & $python -m pip download --only-binary=:all: --dest $wheelhouse -r (Join-Path $root 'requirements.txt')
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao baixar os wheels do wheelhouse.' }
}
if (-not (Get-ChildItem -LiteralPath $wheelhouse -Filter 'pip-*.whl' -File)) {
    & $python -m pip download --only-binary=:all: --dest $wheelhouse pip
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao adicionar pip ao wheelhouse.' }
}
Copy-Item -LiteralPath (Join-Path $root 'packaging') -Destination $stage -Recurse
& $python -m pip install --no-index --find-links $wheelhouse --upgrade -r (Join-Path $stage 'requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Falha ao instalar as bibliotecas no runtime portátil.' }
& $python -c "import numpy, qrcode, soundcard, yt_dlp, PIL; print('Bibliotecas do RodaSom carregadas')"
if ($LASTEXITCODE -ne 0) { throw 'O teste de importação das bibliotecas falhou.' }
& (Join-Path $runtimeDeno 'deno.exe') --version
if ($LASTEXITCODE -ne 0) { throw 'O runtime Deno não iniciou.' }

$legacyQueue = Join-Path $root 'queue_state.json'
$runtimeQueue = Join-Path $root 'data\runtime\queue_state.json'
$queueToCopy = if (Test-Path -LiteralPath $runtimeQueue) { $runtimeQueue } elseif (Test-Path -LiteralPath $legacyQueue) { $legacyQueue } else { $null }
if ($queueToCopy) {
    $queueTarget = Join-Path $stage 'data\runtime'
    New-Item -ItemType Directory -Path $queueTarget -Force | Out-Null
    Copy-Item -LiteralPath $queueToCopy -Destination (Join-Path $queueTarget 'queue_state.json')
}

New-Item -ItemType Directory -Path (Split-Path -Parent $output) -Force | Out-Null
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $output -CompressionLevel Fastest
$hash = (Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath ($output + '.sha256') -Value "$hash  $(Split-Path -Leaf $output)" -Encoding ASCII
$resolvedStage = (Resolve-Path -LiteralPath $stage).Path
$resolvedBuildRoot = (Resolve-Path -LiteralPath $buildRoot).Path
if ($resolvedStage.StartsWith($resolvedBuildRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    Remove-Item -LiteralPath $resolvedStage -Recurse -Force
}
Write-Output "Pacote criado: $output"
Write-Output "SHA-256: $hash"
