# App Builder

把任意网站一键打包成 Android APK 的 Windows 桌面工具。

基于「预置 Android WebView 容器模板 + 配置注入 + Gradle 现场编译」路线实现：不需要安装 Android Studio，不需要懂 Gradle，填好网址和名称点一下就能拿到可安装的 APK。

---

## 下载

最新版本：[**v1.0.0**](https://github.com/lattea-wf/AppBuilder/releases/latest) · 全部版本见 [Releases](https://github.com/lattea-wf/AppBuilder/releases)

| 版本 | 大小 | 说明 | 下载 |
| --- | --- | --- | --- |
| **完整版** | 426 MB | 已内置 JDK 17 / Android SDK 34 / Gradle 8.7，双击即用，**完全离线可构建** | [ApkBuilder-1.0.0-win-x64-full.zip](https://github.com/lattea-wf/AppBuilder/releases/download/v1.0.0/ApkBuilder-1.0.0-win-x64-full.zip) |
| **精简版** | 107 MB | 不含工具链，首次运行弹窗询问后从国内镜像自动下载（约 690 MB） | [ApkBuilder-1.0.0-win-x64-lite.zip](https://github.com/lattea-wf/AppBuilder/releases/download/v1.0.0/ApkBuilder-1.0.0-win-x64-lite.zip) |

> 系统要求：Windows 10 / 11 x64。下载后解压，**整个文件夹一起使用**，不要只拿 exe。

---

## 功能特性

### 打包能力

- **WebView 容器**：JS / DOM Storage / Cookie / 离线缓存 / 文件上传 / 崩溃自动恢复
- **安全加固**：强制 HTTPS 内容策略、阻断跨域 file 访问、默认关闭本地文件访问、SafeBrowsing 开关
- **域名白名单**：仅允许指定域名（支持 `*.example.com` 通配），非白名单链接可选拦截或跳系统浏览器
- **图标自动化**：上传一张 PNG，自动生成 5 种密度 + 圆形图标 + Android 8.0 自适应图标
- **权限分级**：仅网络为必需，相机 / 定位 / 存储 / 麦克风等敏感权限需显式勾选
- **签名管理**：自动生成证书，也可复用「密钥管理」中保存的密钥，或指定自定义 keystore
- **产物合规**：release 构建 + R8 混淆 + `zipalign` 对齐 + `apksigner` v1/v2/v3 签名

### WebView 高级选项

- 强制缩放（绕过网页 `user-scalable=no`，双指可放大可缩小）
- 下拉刷新 / 仅 HTTPS 内容 / 长按选择文本 / 媒体自动播放
- 自定义 User-Agent、自定义 CSS 与 JS 注入
- 缓存模式（无 / 默认 / 高）
- 横竖屏自动适应（关闭时锁定竖屏）
- 自定义退出提示、启动画面时长（默认 300ms）

### 桌面端体验

- 暗夜极简界面，支持简体中文 / English 双语切换
- **双构建引擎**：本地构建（自定义签名、完全离线）或 GitHub Actions 云端构建（本机无需工具链）
- **依赖自举**：本地构建首次运行自动检测 JDK / Android SDK / Gradle，缺失时弹窗询问并从国内镜像下载安装（清华 Adoptium、腾讯云 Gradle、Google 官方仓库）
- **密钥管理**：新建 2048 位 RSA 证书、导入已有 keystore、有效期一览；密码用系统级加密（Windows DPAPI）保存，界面默认打码
- **网站图标自动获取**：填好网址后一键抓取站点 favicon 作为应用图标
- **项目管理**：构建成功后可将项目配置保存到本地，下次一键打开
- 构建日志实时流式输出，默认收起为右下角小胶囊

---

## 快速开始

### 方式一：使用发布包（推荐）

发布包提供两种形态，按需要选一个：

| 形态 | 体积 | 适用场景 |
| --- | --- | --- |
| `ApkBuilder-1.0.0-win-x64-full` | 约 838 MB | **开箱即用**。已内置 JDK / Android SDK / Gradle，双击即可构建，完全离线可用 |
| `ApkBuilder-1.0.0-win-x64-lite` | 约 269 MB | **体积优先**。不含构建工具链，首次运行会弹窗询问，确认后从国内镜像自动下载（约 690 MB） |

使用步骤：

1. 解压后进入对应目录（**整个文件夹一起用**，不要只拿 exe）
2. 双击 `ApkBuilder.exe`
3. 首次运行会检测构建依赖：
   - full 包：环境栏直接显示「构建环境就绪」
   - lite 包：弹窗提示缺少组件，点「是，开始下载」即可自动安装；也可以稍后在主页提示条点「从国内镜像安装」
4. 点击主页中间的 **＋** 新建项目 → 填写网址与应用名 → 点击「开始构建」
5. 构建完成后在「输出目录」中取得 APK

> 内置工具链与下载安装的工具链都存放在程序目录的 `resource/` 下，不写入系统环境变量。移动程序时请连 `resource/` 一起移动。

### 方式二：从源码构建

环境要求：Node.js 18+（推荐 22 LTS）、Windows 10/11 x64。

```bash
# 1. 安装依赖
npm install

# 2. 开发调试（热更新）
npm run dev

# 3. 构建并打包 exe
npm run build
npx electron-builder --win --x64
```

打包产物位于 `release/win-unpacked/`。

若要让 exe 自带离线工具链，把 JDK 17、Android SDK（platform 34 + build-tools 34.0.0 + platform-tools）、Gradle 8.7 放进 `release/win-unpacked/resource/` 对应子目录即可，可参考仓库中的 `build/pack.ps1`。

---

## 使用说明

### 主界面

![主界面](images/home.png)

顶栏左侧三个图标分别是 **语言**、**密钥管理**、**关于**；底部左侧显示构建依赖状态，右侧为版权信息。中间是已保存项目的卡片列表和「新建项目」入口。

### 新建项目

![构建页](images/builder.png)

按分组填写配置，七个分组依次是：基本信息、图标与启动画面、WebView 行为、域名白名单、权限配置、签名配置、可选功能。右下角「构建日志」默认收起，点击展开可看 Gradle 实时输出。

构建成功后弹窗询问是否保存配置，保存后回到主页即可在卡片列表中找到。

### 密钥管理

![密钥管理](images/keys.png)

- 表格列出全部签名密钥：文件名、别名、密钥库密码、密钥密码、有效期
- 密码默认显示为圆点，点眼睛图标临时查看
- 左下 **＋** 新建密钥（2048 位 RSA，可自定义有效期与随机密码）
- 右侧 **⬆** 上传已有 keystore 文件（会校验别名与密码是否匹配）

密钥库中有密钥时，构建页的「签名配置」会多出 **使用已有密钥** 选项，可选择现有密钥或继续自动生成新密钥。

### 云端构建（GitHub Actions）

首次启动会先询问使用「本地构建」还是「云端构建」，也可以在构建页的「构建方式」里随时切换。

云端构建的流程：

1. 在构建页选择「云端构建」
2. 首次使用需粘贴一个 GitHub Personal Access Token（细粒度令牌，勾选 `Actions: Read and write` 与 `Contents: Read`）
   - 令牌用系统加密（DPAPI）存在本机，不会写进项目、不会上传
3. 点「云端构建」，程序会触发本仓库的 `build-apk.yml` 工作流，实时显示排队 / 编译进度，完成后自动下载 APK 到输出目录

三条限制需要知道：

- 云端产物是 **临时 debug 签名**，只能安装测试，**不能上架、不能覆盖正式版**；正式发布请用本地构建
- 云端构建**不处理自定义图标**，统一使用内置默认图标（图标请用本地构建）
- 云端构建依赖 GitHub Actions，**公开仓库免费不限时长**，私有仓库受每月额度限制

### 语言切换

![语言](images/lang.png)

点顶栏地球图标，可在「简体中文 / English」之间切换，选择结果会记住。

### 关于 / 反馈 / 检查更新

![关于](images/about.png)

「关于」弹窗左侧三个标签页：

- **关于**：作者、GitHub 仓库、联系方式、赞助支持入口、开源许可证全文
- **建议**：跳转到 GitHub 仓库提交 Issue
- **检查更新**：读取 GitHub 最新 Release 与当前版本比对

---

## 依赖环境

| 组件 | 版本 | 用途 |
| --- | --- | --- |
| JDK | 17 | Gradle 与签名工具运行环境 |
| Android SDK Platform | 34 (Android 14) | 编译目标 |
| Android Build-Tools | 34.0.0 | `aapt2` / `zipalign` / `apksigner` |
| Android Platform-Tools | 最新 | Android 调试桥 |
| Gradle | 8.7 | 构建系统（配合 AGP 8.1.4） |

所有工具都存放在程序目录下的 `resource/` 中，**不污染系统环境变量**。

---

## 技术栈

| 层 | 技术 |
| --- | --- |
| 桌面 GUI | Electron 33 + React 18 + TypeScript |
| 构建工具 | electron-vite、electron-builder |
| 编排层 | Node.js（模板注入 / 图标生成 / Gradle 调用 / 签名对齐） |
| Android 容器 | Java + AndroidX + Gradle 8.7 + AGP 8.1.4 |

---

## 目录结构

```
apk-builder/
├── src/
│   ├── main/              主进程
│   │   ├── index.ts       IPC 注册与窗口管理
│   │   ├── builder.ts     构建流水线编排
│   │   ├── template.ts    模板展开、Manifest 注入、Config.java 生成
│   │   ├── icons.ts       多分辨率图标生成
│   │   ├── signing.ts     keytool / zipalign / apksigner
│   │   ├── keys.ts        密钥管理（加密存储）
│   │   ├── bootstrap.ts   依赖检测与镜像下载
│   │   ├── env.ts         工具链检测
│   │   └── process.ts     子进程封装
│   ├── preload/           contextBridge 暴露的 API
│   ├── renderer/          React 界面
│   └── shared/            类型定义、校验规则、i18n 词典
├── templates/
│   └── webview-template/  Android 容器工程模板（打包进 app.asar）
│   └── default-icons/     云端构建使用的默认图标集
├── scripts/
│   └── prepare-ci.mjs     云端构建（GitHub Actions）用的工程生成脚本
├── .github/workflows/
│   └── build-apk.yml      GitHub Actions 云端构建工作流
├── build/                 图标生成脚本、打包脚本
├── electron-builder.yml   打包配置
└── LICENSE
```

---

## 常见问题

**Q：双击 exe 没反应 / 闪退？**
A：确认是解压后运行，且 `resource/` 与 `resources/` 目录和 exe 在同一层。只复制 exe 会缺少运行依赖。

**Q：构建时报「构建环境不完整」？**
A：点环境栏的「重新检测」查看具体缺哪一项。也可以在主页的提示条点「从国内镜像安装」自动补齐。

**Q：构建很慢？**
A：首次构建需要下载 Gradle 与 AndroidX 依赖，通常 3–10 分钟；之后有缓存会快很多（约 1–2 分钟）。

**Q：APK 装不上 / 提示签名冲突？**
A：同一包名的应用必须用同一签名。请勿在两次发布之间更换签名密钥；升级版本时保持包名和签名不变。

**Q：想改用自定义签名文件？**
A：在「密钥管理」里上传 keystore，然后构建页签名方式选「使用已有密钥」。

---

## 许可证

本项目基于 [MIT License](LICENSE) 开源，Copyright (c) 2026 lattea-wf。

你可以自由使用、修改和再分发，包括商业用途，但须在副本中保留原始版权声明与许可声明。

---

## 联系与支持

- 作者：lattea-wf
- GitHub：<https://github.com/lattea-wf/AppBuilder>
- 联系方式：QQ 1926774812（不常在线）邮箱 cx2043310@gmail.com
- 问题反馈：<https://github.com/lattea-wf/AppBuilder/issues>
- 赞助支持：<https://afdian.com/a/23tgj7u8>
