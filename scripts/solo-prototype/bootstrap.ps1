param([switch]$Data)
$ErrorActionPreference = 'Stop'
$prototypeRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$prototypeBase = Join-Path $prototypeRoot '.local/runtime/separator/py/python.exe'
$prototypeEnv = Join-Path $prototypeRoot '.local/solo-prototype/venv'
$prototypePython = Join-Path $prototypeEnv 'Scripts/python.exe'
if (-not (Test-Path -LiteralPath $prototypeBase)) {
    throw 'Primero prepara el runtime local existente con npm run separation:prepare. No se modifica la release.'
}
if (-not (Test-Path -LiteralPath $prototypePython)) {
    & $prototypeBase -m venv --system-site-packages $prototypeEnv
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear el entorno del prototipo' }
}
# Install the exact tested overlay without resolving Basic Pitch's legacy TF/NumPy
# requirements. CPU Torch and Demucs are inherited read-only from the existing runtime.
& uv pip install --python $prototypePython --link-mode copy --no-deps -r (Join-Path $PSScriptRoot 'requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'No se pudieron preparar las dependencias' }
$prototypeArgs = @((Join-Path $PSScriptRoot 'prepare.py'))
if ($Data) { $prototypeArgs += '--data' }
& $prototypePython @prototypeArgs
if ($LASTEXITCODE -ne 0) { throw 'No se pudieron preparar los recursos' }
