$ErrorActionPreference = 'Stop'
$port = 8765
$python = 'E:\python\python.exe'
$pidFile = Join-Path $PSScriptRoot '手机预览进程号.txt'
$outLog = Join-Path $PSScriptRoot '手机预览输出.txt'
$errLog = Join-Path $PSScriptRoot '手机预览错误.txt'
if (Test-Path $pidFile) {
  $oldPid = [int](Get-Content $pidFile -Raw)
  if (Get-Process -Id $oldPid -ErrorAction SilentlyContinue) {
    Stop-Process -Id $oldPid -Force
    Start-Sleep -Milliseconds 500
  }
}
$p = Start-Process -FilePath $python -ArgumentList 'server.py' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput $outLog -RedirectStandardError $errLog
Set-Content -Path $pidFile -Value $p.Id -Encoding ascii
Start-Sleep -Milliseconds 400
Write-Output '共享预览服务已启动。请在同一 Wi-Fi 的手机浏览器打开：'
$interfaces = [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object {$_.OperationalStatus -eq 'Up' -and $_.NetworkInterfaceType -eq 'Wireless80211'}
$ips = foreach ($interface in $interfaces) { foreach ($address in $interface.GetIPProperties().UnicastAddresses) { if ($address.Address.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork -and $address.Address.ToString() -notlike '169.254.*') { $address.Address.ToString() } } }
foreach ($ip in ($ips | Sort-Object -Unique)) { Write-Output "http://${ip}:$port/nanhu-map-prototype.html" }
Write-Output '所有访问者看到同一份标记；联系信息也会对局域网访问者显示。'
Write-Output '停止服务：运行“停止手机预览.ps1”。'