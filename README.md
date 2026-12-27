# 西班牙语 180 天 B2 冲刺计划（云端 PWA 网页小程序）

将本地的 Markdown 西班牙语学习计划（A1 → B2）自动编译为**手机端随身网页小程序（PWA）**，托管在 **GitHub Pages**，并通过 **Firebase Auth + Cloud Firestore** 实现手机/电脑实时云同步。

## 核心特性

- **Markdown 单一数据源**：继续使用 [progress.md](./progress.md)、[vocabulary.md](./vocabulary.md)、[grammar-summary.md](./grammar-summary.md) 与 `notes/Day*.md` 编写每日计划；每次推送至 GitHub `main` 分支，GitHub Actions 自动运行 [scripts/build_data.py](./scripts/build_data.py) 编译并发布到 GitHub Pages。
- **每日 4 步闯关式学习流**：精讲（附西语例句点击朗读）→ 词汇表与 3D 闪卡（支持 0.75x 慢速与磨耳朵连播）→ 互动课后练习 / 100 分周测倒计时自评 → 个人笔记与一键打卡。
- **PWA 移动端体验**：手机浏览器打开网址后选择「添加到主屏幕」，即可全屏无地址栏运行，并支持离线缓存。
- **Firebase 云端实时同步**：支持 Google 登录与邮箱密码登录，打卡进度、词卡熟练度、作答草稿、周测分数与错题本跨设备自动同步，并配备严格的按用户隔离安全规则 [firestore.rules](./firestore.rules)。

---

## 日常更新课程流程（Day 015 – Day 180）

1. 在 `notes/` 目录新增 `Day015-xxx.md`（保持现有标题、词汇表与 `<details>` 答案结构）。
2. 更新 `progress.md`、`vocabulary.md` 与 `grammar-summary.md`。
3. 提交并推送至 GitHub：
   ```bash
   python scripts/build_data.py
   python scripts/build_audio.py
   git add .
   git commit -m "feat: add Day 015 lesson"
   git push
   ```
4. 等待约 30–60 秒，GitHub Actions 会自动更新线上网页小程序。

---

## 开启 Firebase 多端云同步（2 分钟一次性配置）

网页小程序默认可在本地离线使用；如需手机/电脑自动实时云同步：

1. 打开 [Firebase Console](https://console.firebase.google.com/) 创建免费项目（Spark 免费套餐完全够用）。
2. 在 **Authentication → Sign-in method** 开启 **Google** 和/或 **电子邮件/密码** 登录。
3. 在 **Authentication → Settings → Authorized domains** 添加你的 GitHub Pages 域名（例如 `labuzi.github.io`）以及 `localhost`。
4. 在 **Firestore Database** 创建数据库（Standard Edition），并在 **规则（Rules）** 标签页粘贴本仓库的 [firestore.rules](./firestore.rules) 内容并点击发布。
5. 在 **项目设置 → 你的应用** 添加一个 **Web 应用**，复制 `firebaseConfig`：
   - **推荐全局生效**：把配置填入 [web/js/firebase-config.js](./web/js/firebase-config.js) 的 `DEFAULT_FIREBASE_CONFIG` 后推送到 GitHub；
   - **或临时在单台设备生效**：直接在网页小程序底部「☁️ 我的」页面粘贴配置保存。

---

## 本地开发与预览

```bash
python scripts/build_data.py
python -m http.server 8000 --directory web
# 浏览器打开 http://localhost:8000
```
