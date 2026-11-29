$pidFile = Join-Path $PSScriptRoot '公网测试隧道进程号.txt'
if (-not (Test-Path -LiteralPath $pidFile)) { Write-Output '没有找到公网隧道进程记录。'; exit }
$tunnelPid = [int](Get-Content -LiteralPath $pidFile -Raw)
$tunnel = Get-Process -Id $tunnelPid -ErrorAction SilentlyContinue
if ($tunnel -and $tunnel.ProcessName -eq 'cloudflared') { Stop-Process -Id $tunnelPid -Force; Write-Output '公网测试隧道已停止。' } else { Write-Output '公网测试隧道当前没有运行。' }
Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
