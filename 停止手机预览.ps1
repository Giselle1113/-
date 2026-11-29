$pidFile = Join-Path $PSScriptRoot '手机预览进程号.txt'
if (-not (Test-Path $pidFile)) { Write-Output '没有找到预览服务进程记录。'; exit }
$serverPid = [int](Get-Content $pidFile -Raw)
$process = Get-Process -Id $serverPid -ErrorAction SilentlyContinue
if ($process) { Stop-Process -Id $serverPid -Force; Write-Output '手机预览服务已停止。' } else { Write-Output '预览服务当前没有运行。' }
Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue