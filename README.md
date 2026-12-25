# 影刃对决（Shadow Clash Mobile）

一款**专为手机横屏设计、3 秒上手、点击链接即可异地远程联机**的极简 2D 双人格斗小游戏。

## 玩法极简说明

- **左手**：`◀` `▶` 左右移动（支持单指不抬手左右滑动切换方向）
- **右手 6 键**：
  - **攻**：普攻（连按出招）
  - **跳**：跳跃躲招 / 空中攻击
  - **防**：按住举盾格挡，直接减伤 80%
  - **闪**：快速无敌瞬步闪避（CD 2.5 秒）
  - **技**：角色专属强力技能（CD 4 秒）
    - **青影（疾风忍影）**：疾风瞬斩（高速突进斩击）
    - **金玄（雷法异人）**：掌心雷光波（远程金色雷球）
  - **大**：攻防攒满 100% 能量点亮，按下释放全屏特写大招！
- **赛制**：三局两胜（BO3），每局 60 秒，打完点「再来一局」原地再战。
- *(电脑端调试键位：`A/D` 移动、`W/空格` 跳跃、`J` 攻、`K` 防、`L/Shift` 闪、`U` 技、`I` 大招)*

---

## 2 分钟免费云端上线（拿到永久链接发微信开打）

本项目为**单端口一体化 Node.js 应用**（网页 + WebSocket 联机共用同一端口），内置 [render.yaml](./render.yaml) 和 [Dockerfile](./Dockerfile)，推荐部署到 **Render 免费版**（无需绑定信用卡，支持新加坡节点，国内手机通常可直连）：

### 第 1 步：推到你的 GitHub 仓库
1. 在 GitHub 上点击右上角 `+` → **New repository**，建一个空仓库（比如叫 `shadow-clash-mobile`，Public/Private 都行）。
2. 在本项目根目录执行（把下面地址换成你刚建的仓库地址）：
   ```bash
   git remote add origin https://github.com/你的用户名/shadow-clash-mobile.git
   git push -u origin main
   ```

### 第 2 步：在 Render 一键免费部署
1. 打开 [https://render.com](https://render.com)，用 GitHub 账号一键登录。
2. 点击右上角 **New +** → 选择 **Blueprint**（或 **Web Service**）：
   - 选中你的 `shadow-clash-mobile` 仓库；
   - 如果选 Blueprint，会自动读取 `render.yaml`（已配好 **Singapore 新加坡区域** + **Free 免费套餐** + 自动构建启动）；
   - 如果手动选 Web Service：
     - **Region**: `Singapore`
     - **Build Command**: `npm install && npm run build`
     - **Start Command**: `npm start`
     - **Instance Type**: `Free`
3. 等待 2～3 分钟部署完成，顶部会出现你的永久网址，例如：
   `https://shadow-clash-mobile.onrender.com`

### 第 3 步：发给朋友开打！
1. 手机浏览器打开你的网址 → 点 **「创建对战房间」** → 点 **「复制邀请链接」**。
2. 把复制的链接（形如 `https://你的网址/?room=4829`）直接发到微信/QQ。
3. 朋友在手机上点开链接就会**自动进入你的房间**，两人各点「准备开打」立刻开干！

> **提示**：Render 免费实例在 15 分钟无人访问后会进入休眠，下次第一次打开链接时页面会显示「服务器唤醒中」，耐心等待约 20–40 秒就会自动连上并流畅对战。

---

## 本地运行与测试

```bash
# 安装依赖
npm install

# 开发模式（前端热更新 + 后端热重载）
npm run dev

# 生产打包并单端口启动（http://localhost:3000）
npm run build
npm start

# 类型检查与自动化测试
npm run typecheck
npm test
```
