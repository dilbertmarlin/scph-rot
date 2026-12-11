$ErrorActionPreference = "Stop"
$proj = Split-Path -Parent $PSScriptRoot
$sdk  = "$proj\toolchain\PSn00bSDK-0.24-win32"
$gcc  = "$sdk\bin\mipsel-none-elf-gcc.exe"
$elf2x = "$sdk\bin\elf2x.exe"
$inc  = "$sdk\include\libpsn00b"
$lib  = "$sdk\lib\libpsn00b\release"
$ld   = "$sdk\lib\libpsn00b\ldscripts\exe.ld"

$src  = "$proj\homebrew\src\main.c"
$obj  = "$proj\homebrew\scene3d.o"
$elf  = "$proj\homebrew\scene3d.elf"
$exe  = "$proj\homebrew\scene3d.exe"

Write-Host "Compiling native PS1 3D scene (MIPS R3000A)..."
& $gcc -O2 -fno-strict-aliasing -g -Wall -ffreestanding -fno-builtin -nostdlib -fdata-sections -ffunction-sections `
  -fsigned-char -fno-strict-overflow -msoft-float -march=r3000 -mtune=r3000 -mabi=32 `
  -mno-mt -mno-llsc -G8 -fno-pic -mno-abicalls -mgpopt -mno-extern-sdata `
  -DPSN00BSDK=1 -DNDEBUG=1 -I"$inc" -c "$src" -o "$obj"

Write-Host "Linking PS1 ELF..."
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

Write-Host "Converting ELF -> PS-X EXE..."
& $elf2x "$elf" "$exe"
Get-Item "$exe" | Select-Object Name, Length
