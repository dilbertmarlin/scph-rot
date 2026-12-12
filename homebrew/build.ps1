param(
  [ValidateSet("all", "scene3d", "synth")]
  [string]$Target = "all"
)

$ErrorActionPreference = "Stop"
$proj = Split-Path -Parent $PSScriptRoot
$sdk  = "$proj\toolchain\PSn00bSDK-0.24-win32"
$gcc  = "$sdk\bin\mipsel-none-elf-gcc.exe"
$elf2x = "$sdk\bin\elf2x.exe"
$inc  = "$sdk\include\libpsn00b"
$lib  = "$sdk\lib\libpsn00b\release"
$ld   = "$sdk\lib\libpsn00b\ldscripts\exe.ld"

function New-PsxExecutable([string]$Name, [string]$Source) {
  $src = "$PSScriptRoot\src\$Source"
  $obj = "$PSScriptRoot\$Name.o"
  $elf = "$PSScriptRoot\$Name.elf"
  $exe = "$PSScriptRoot\$Name.exe"

  Write-Host "Compiling $Name (MIPS R3000A)..."
  & $gcc -O2 -fno-strict-aliasing -g -Wall -ffreestanding -fno-builtin -nostdlib -fdata-sections -ffunction-sections `
    -fsigned-char -fno-strict-overflow -msoft-float -march=r3000 -mtune=r3000 -mabi=32 `
    -mno-mt -mno-llsc -G8 -fno-pic -mno-abicalls -mgpopt -mno-extern-sdata `
    -DPSN00BSDK=1 -DNDEBUG=1 -I"$inc" -c "$src" -o "$obj"
  if ($LASTEXITCODE) { throw "Failed to compile $src" }

  & $gcc -nostdlib -static -G8 "-Wl,-gc-sections" "-T$ld" "$obj" `
    "-Wl,--start-group" `
    "$lib\libpsxgpu_exe_gprel.a" `
    "$lib\libpsxgte_exe_gprel.a" `
    "$lib\libpsxetc_exe_gprel.a" `
    "$lib\libpsxapi_exe_gprel.a" `
    "$lib\libc_exe_gprel.a" `
    -lgcc `
    "-Wl,--end-group" `
    -o "$elf"
  if ($LASTEXITCODE) { throw "Failed to link $elf" }

  & $elf2x "$elf" "$exe"
  if ($LASTEXITCODE) { throw "Failed to convert $exe" }
  Get-Item -LiteralPath $exe | Select-Object Name, Length
}

if ($Target -in "all", "scene3d") { New-PsxExecutable "scene3d" "main.c" }
if ($Target -in "all", "synth") { New-PsxExecutable "synth" "synth.c" }
