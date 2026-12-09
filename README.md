# AI 工作台 · AI Workbench

[中文](#中文) · [English](#english)

![AI Workbench](docs/screenshots/home-en.png)

---

## 中文

说一句话，交给几位 AI 接力做完，结果交到你手上。

- **Claude** 听懂你这句话，拆活、分派；
- **DeepSeek** 干复杂的活：写东西、推理、调研、做页面；
- **Codex** 干后端的活：接口、数据、脚本、测试（没接上时由 DeepSeek 代班）。

谁做的活就由另一位来查，没过就打回去改，改不好会停下来告诉你卡在哪。要改文件的活先在一份副本里改，你点「收下」之前不会动你的项目。

它跑在你自己的 Mac 上：任务记录、记忆、Key 都存在本机，不连任何云服务，也不收集使用数据。

界面有中文和英文，默认跟随系统，可以在「设置 → 语言」里换。

![首页](docs/screenshots/home.png)

![结果](docs/screenshots/result.png)

### 安装

需要：Apple 芯片的 Mac（M1 及以后），macOS 12 或更新。

1. 到 [Releases](../../releases) 下载最新的 `AI-Workbench-版本号-arm64.dmg`。
2. 双击打开，把「AI 工作台」拖进「应用程序」。
3. 第一次打开时，macOS 会提示「无法验证开发者」，因为这个 App 没有做苹果签名。打开方法：在「应用程序」里**右键点它 → 打开 → 再点一次「打开」**。如果系统只给「移到废纸篓」，去「系统设置 → 隐私与安全性」，在下面点「仍要打开」。
4. 打开后点左下角「设置」，把 AI 接上：
   - **Claude**：装好 [Claude Code](https://docs.anthropic.com/claude-code)，在「终端」里运行 `claude auth login`，用你的 Claude 账号登录。
   - **DeepSeek**：在 [platform.deepseek.com](https://platform.deepseek.com) 申请一个 Key，填进去（按次付费）。
   - **Codex**（可选）：运行 `npm install -g @openai/codex && codex login` 用 ChatGPT 账号登录，或者填一个 OpenAI Key。
5. 第一次打开时是「演练模式」：不连 AI、不花钱，先看看流程。接好 AI 后，在「设置 → 更多」里把「演练模式」关掉，就开始真干活了。

数据存在 `~/Library/Application Support/AI Workbench/data/`。删掉这个文件夹就是全部清空。

### 从源码运行

需要 Node.js 22 或更新。

```bash
npm install
npm test
npm run build
npm start
```

然后在浏览器打开 `http://127.0.0.1:3210`。源码模式的数据存在项目下的 `.workbench-data/`，不会动到安装版的数据。

自己打安装包：

```bash
npm run dist
```

安装包在 `release/` 里。

### 说明

- 界面上用来区分各家 AI 的小图标来自 [simple-icons](https://simpleicons.org)（CC0），头像里的小形象是照着各家 logo 画的二创。这些商标归各自的公司所有，本项目和这些公司没有任何关系，也没有得到它们的认可。
- 用哪家 AI，就要遵守哪家的服务条款和可用地区。
- 协议：[MIT](LICENSE)。

---

## English

Say one sentence. A small relay of AIs gets it done and hands you the result.

- **Claude** understands your request, splits it into pieces and hands them out.
- **DeepSeek** does the heavy work: writing, reasoning, research, web pages.
- **Codex** does the backend work: APIs, data, scripts, tests. If Codex isn't connected, DeepSeek fills in.

Whoever does a piece, another AI checks it. If it doesn't pass, it goes back for fixes; if it still can't pass, the app stops and tells you where it's stuck. Anything that changes files is done in a separate copy first, and nothing touches your project until you click "Accept".

It runs on your own Mac. Tasks, memory and API keys stay on your machine. No cloud service, no telemetry.

The interface comes in English and Chinese. It follows your system language by default; change it in Settings → Language.

![A finished task](docs/screenshots/result-en.png)

![Dark mode](docs/screenshots/home-dark-en.png)

### Install

Requires an Apple silicon Mac (M1 or later) on macOS 12 or newer.

1. Download the latest `AI-Workbench-<version>-arm64.dmg` from [Releases](../../releases).
2. Open it and drag "AI 工作台" (AI Workbench) into Applications.
3. The app is not signed by Apple, so macOS will say it can't verify the developer. To open it the first time, **right-click the app in Applications → Open → Open**. If macOS only offers "Move to Trash", go to System Settings → Privacy & Security and click "Open Anyway".
4. Click Settings (bottom left) and connect the AIs:
   - **Claude**: install [Claude Code](https://docs.anthropic.com/claude-code), then run `claude auth login` in Terminal.
   - **DeepSeek**: get an API key at [platform.deepseek.com](https://platform.deepseek.com) and paste it in (pay as you go).
   - **Codex** (optional): run `npm install -g @openai/codex && codex login`, or paste an OpenAI API key.
5. The app starts in demo mode: no AI calls, no cost, just a walkthrough. Once the AIs are connected, turn off "Demo mode" under Settings → More to start real work.

Data lives in `~/Library/Application Support/AI Workbench/data/`. Delete that folder to wipe everything.

### Run from source

Requires Node.js 22 or newer.

```bash
npm install
npm test
npm run build
npm start
```

Then open `http://127.0.0.1:3210`. Source mode keeps its data in `.workbench-data/` inside the project, separate from the installed app.

To build the installer:

```bash
npm run dist
```

The DMG ends up in `release/`.

### Notes

- The small provider icons come from [simple-icons](https://simpleicons.org) (CC0), and the avatars are fan-drawn takes on each company's logo. All trademarks belong to their owners. This project is not affiliated with or endorsed by any of them.
- Using a provider means following that provider's terms and regional availability.
- License: [MIT](LICENSE).
