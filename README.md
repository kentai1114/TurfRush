# Turf Rush 地盤戰

拖動出兵、攻佔地盤嘅即時策略小遊戲。純 HTML/CSS/JS，**冇 server、冇 build、冇第三方 library**，手機瀏覽器打開就玩，加到主畫面之後仲可以離線玩。

## 玩法

- 每個圓圈係一個基地，數字係兵力。自己（藍色）同敵人嘅基地會自己加兵，中立（灰色）唔會。
- **每個基地最多 40 兵**，滿咗會變金色框，唔會再加。
- **只可以攻打同你地盤相連嘅格**。⛰ 山係障礙，過唔到。兵會沿住你自己嘅地盤一路行去前線，所以要一格一格咁推進。
- **拖** 自己基地去目標：成個基地嘅兵出發。拖嘅時候經過其他自己基地，會一齊出兵。
- 或者 **撳一下** 自己基地，再撳目標。
- **單次 vs 自動** 唔使撳掣，睇你拖到目標之後點做：
  - **即刻放手**：送一次（成個基地嘅兵）。
  - **㩒住目標 3 秒**：目標外面會有個藍色圈慢慢填滿，滿咗就變 **自動送兵**（補給線）。個基地會不停將新兵送去目標；目標係自己基地而且滿 40 就會暫停。有補給線嘅基地有個 ⟳ 標記，**撳一下嗰個基地就取消**。
  - 撳一下自己基地、再撳目標都得，喺目標度㩒住 3 秒一樣係自動。
- 兵去到敵方基地會一對一抵銷，兵力跌穿 0 就攻佔。兩隊兵喺半路撞到都會互相抵銷。
- 大啲嘅地盤（有外圈）加兵快啲。
- 消滅晒所有敵人就過關。關卡越後，敵人越多、山越多，AI 越快、越進取，而且識將後方啲兵運去前線。進度存喺瀏覽器 localStorage。

## 本機試玩

```bash
cd public && python3 -m http.server 8000
```

然後打開 http://localhost:8000 。手機同電腦喺同一個 Wi‑Fi，可以用 `http://<電腦IP>:8000` 試。

## 放上 GitHub Pages（GitHub Actions 自動部署）

1. 喺 GitHub 開一個新 repo，然後 push 呢個資料夾上去 `main` branch：
   ```bash
   git init
   git add .
   git commit -m "Turf Rush"
   git branch -M main
   git remote add origin https://github.com/<你個帳號>/<repo名>.git
   git push -u origin main
   ```
2. 去 repo 嘅 **Settings → Pages → Build and deployment → Source**，揀 **GitHub Actions**。
3. 去 **Actions** tab 睇 “Deploy to GitHub Pages” 跑完（第一次如果喺第 2 步之前已經跑咗失敗，撳 **Re-run** 或者 **Run workflow**）。
4. 網址會係 `https://<你個帳號>.github.io/<repo名>/`。

之後每次 push 去 `main` 都會自動更新。

## 加到手機主畫面（離線玩）

- **iPhone (Safari)**：分享 → 加至主畫面
- **Android (Chrome)**：⋮ → 加到主畫面 / 安裝應用程式

開過一次之後就會 cache 晒，冇網都玩到。更新咗遊戲之後，玩家第二次開就會攞到新版；想即刻全部換新，可以改 `public/sw.js` 入面嘅 `CACHE` 版本號。

## 檔案

| 檔案 | 用途 |
| --- | --- |
| `public/index.html` | 畫面、選單 |
| `public/style.css` | 樣式 |
| `public/game.js` | 遊戲邏輯：地圖生成（Voronoi）、兵團、碰撞、AI、關卡 |
| `public/sw.js`、`manifest.webmanifest` | PWA 離線同安裝 |
| `.github/workflows/deploy.yml` | GitHub Pages 自動部署 |
