# 捲款黔逃 Cash & Run

4～10 人網頁派對遊戲（創意唬爛 × 心理博弈 × 輕度陣營推理），依 `gdd_v1_3.md` 實作。
純靜態網頁 + PeerJS P2P（房主權威制），零後端、零資料庫，可直接部署到 GitHub Pages。

## 檔案結構

```
index.html          入口頁
css/style.css       風格 B：復古當鋪傳單 × Neo-Brutalism（Mobile-First）
prompts.json        題庫（抵押品 50、用途 50、事件 15、AFK 文案 10）
js/config.js        人數表、階段秒數、落網門檻、金額格式
js/deck.js          Fisher-Yates 牌堆、耗盡自動重洗
js/scoring.js       事件規則、下注驗證、回合計分、排名與稱號（純函式）
js/host.js          房主權威狀態機（LOBBY → … → GAME_OVER）、AFK、斷線重算、機器人
js/app.js           PeerJS 連線、畫面路由、聊天室、倒數、動作分派
js/screens.js       各階段畫面
js/canvas.js        300×300 手繪畫板（webp 0.6 壓縮）
js/audio.js         5 個 WebAudio 合成音效
tests/run.mjs       引擎單元測試（node tests/run.mjs）
```

## 本機執行

ES Module 需要透過 HTTP 開啟（不能直接雙擊 index.html）：

```powershell
python -m http.server 8765
```

然後開 http://localhost:8765 。

### 開發用網址參數

| 參數 | 作用 |
| --- | --- |
| `?bots=5` | 房主開房時自動加入 5 個機器人（會自動準備、交卷、投票、下注） |
| `?solo` | 不連 PeerJS 伺服器，純本機跟機器人玩（可離線測試 UI） |
| `?room=1234` | 邀請連結：自動填入房號 |

例：`http://localhost:8765/?solo&bots=5` 一個人就能跑完整局。房主在每個計時階段都有「跳過／下一步」按鈕。

### 測試

```powershell
node tests/run.mjs
```

涵蓋人數表、落網門檻、牌堆、下注互斥、各事件計分、最終回合 ×2、4～10 人與雙老賴全流程模擬、斷線重連。

## 部署到 GitHub Pages

1. 把整個資料夾推到 GitHub repo（`.claude/`、`tests/`、`gdd_v1_3.md` 可不上傳）。
2. Repo → Settings → Pages → Source 選 `Deploy from a branch`，分支選 `main`、資料夾 `/ (root)`。
3. 幾分鐘後即可用 `https://<帳號>.github.io/<repo>/` 開房。

## 連線說明與限制

- 房號 = PeerJS 節點 `cashrun-XXXX`，使用 PeerJS 免費公用信令伺服器（`0.peerjs.com`）與 Google STUN。
- 少數嚴格 NAT／企業網路可能無法打通 P2P（沒有 TURN 中繼），建議大家連同一個 Wi-Fi 或用手機網路。
- 房主是唯一真理來源：**房主關閉或重新整理分頁，整個房間就會解散**（有離開警告與螢幕防休眠）。
- 玩家重新整理或短暫斷線：會自動用同一分頁的鑰匙回到原座位，遊戲不中斷。
- 遊戲開始後禁止新玩家中途加入；斷線玩家的交卷／下注由系統 AFK 代填。

## 實作上的規則詮釋（GDD 未明確處）

- 金額內部以「千美金」整數計算（`100` = $100K），結果四捨五入。
- 年關軋票夜 ×2 只套用在正收益；誣告罰款不加倍。
- 老賴落網時，借錢給他的老闆一樣拿不回錢（充公）；「呆帳保險」只在老賴潛逃成功時理賠。
- 國稅局查稅：只對吸金最多者的「分紅／捲款」課 20%，不含清白賠償金。
- 突發事件在拉票階段就公布給全員，讓老闆們邊聽邊盤算。
- 落網門檻依「開獎當下在線的老闆數」計算；2 位以下老闆需全中。
