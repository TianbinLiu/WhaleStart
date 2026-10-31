# 打包

- `WhaleStart.iss`：Inno Setup 6 脚本。把 `SrcDir` 指向一份完整的运行目录（含 Electron、`resources/runtime`、`resources/vendor`），用 `ISCC.exe WhaleStart.iss` 编译，产物为 `WhaleStart-Setup-<版本>.exe`。
- `ChineseSimplified.isl`：安装向导的简体中文文案（取自 Inno Setup 官方仓库 Files/Languages/Unofficial）。
- 便携包：`7z a -tzip WhaleStart-portable-<版本>.zip WhaleStart -xr!storage.ini "-xr!Uninstall WeChatAgent.exe" -xr!*.bak-* -xr!icon-launch*.ico`，其中 `WhaleStart\app` 指向运行目录。
- `release-notes-<版本>.md`：Release 说明。

机器专属文件（`storage.ini`、旧卸载程序、备份、`icon-launch*.ico`）不打进任何包。
