# 矿大南湖失物招领地图

一个用于中国矿业大学南湖校区的失物招领地图原型。网页以校园地图为底图，支持添加和浏览拾取记录、按类别筛选、按物品名称搜索、查看放置地点和照片，并由发布者管理自己的记录。

## 本地运行

1. 安装 Python 3。
2. 在 PowerShell 中进入项目目录并运行：

   ```powershell
   python .\server.py
   ```

3. 在本机浏览器打开 `http://localhost:8765/nanhu-map-prototype.html`。
4. 同一 Wi-Fi 下的手机可通过运行 `启动手机预览.ps1` 输出的网址访问。

## 数据与文件

- `server.py`：本地共享 API 和静态文件服务。
- `nanhu-map-prototype.html`：地图、列表和交互界面。
- `启动手机预览.ps1`、`停止手机预览.ps1`：局域网预览服务脚本。
- 上传照片和共享记录保存在本机的 `uploads/` 和 `markers.json` 和 `bounties.json` 中，不应提交到代码仓库。

地图底图来自中国矿业大学基建与修缮处发布的南湖校区规划图。
