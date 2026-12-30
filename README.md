# 星蚀 · 深空之眼

一款面向 Windows 的双屏互动动态壁纸。深空中的巨眼会跟随所在屏幕的鼠标，配有八种配色和五种外观形态。

![赤曜配色预览](赤曜-预览.png)

## 快速体验

1. 下载仓库里的 [`星蚀-赤曜便携版.zip`](星蚀-赤曜便携版.zip) 并解压。
2. 保持压缩包内的 EXE、配置文件、网页和运行库在同一目录。
3. 双击 `星蚀.exe`。程序面向 64 位 Windows，使用系统已安装的 Microsoft Edge WebView2 Runtime。
4. 在控制窗或托盘菜单选择配色和形态。双屏时鼠标只驱动当前所在屏幕的眼睛。

更完整的交互说明见 [`使用说明.md`](使用说明.md)。

## 配色与形态

- 配色：赤红、地狱黑、芭比粉、绯红、星海蓝、奶桃粉、月白、翡翠青。
- 形态：星翼、天仪、荆冠、棱镜、星盘。
- 在空闲时降低渲染帧率和分辨率以减轻桌面负载，检测到交互后恢复。

## 源码与构建

网页代码和图片资源位于 `源码` 目录，Three.js 及其许可证也随源码保存在 `源码/vendor/three`。

重新生成离线网页和 Windows 程序可在仓库根目录执行：

```powershell
python .\源码\pack.py
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /target:winexe /platform:x64 /out:星蚀.exe /win32manifest:源码\night.manifest /win32icon:源码\星蚀.ico /reference:运行库\Microsoft.Web.WebView2.Core.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll 源码\Star.cs
```

网页可用支持 WebGL 2 的浏览器离线打开。桌面程序退出后会还原原桌面背景，不设置开机自启。

## 第三方组件

网页内含 Three.js，许可证随附于 `源码/vendor/three/LICENSE.txt`。WebView2 运行库许可证见 `运行库/LICENSE.txt`。

仓库未为原创程序和视觉素材附加通用开源许可证。
