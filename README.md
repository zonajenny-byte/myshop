# myshop — AuraPlayground

> 每天進步一點，成為更好的自己

AuraPlayground 販售水晶、手作小物與能量選物。商品可透過後台上下架。

React + Vite 前端，`server/` 是配套的 Node 後端。**前端沒有後端也能跑**——沒設定 `VITE_API_BASE` 時進預覽模式，用假資料查看商店與後台流程。

---

## 跑起來

### 只想看前端（預覽模式，不用後端）

```bash
npm install
npm run dev
```

打開 http://localhost:5173，商店和後台都能點，資料是假的或存在瀏覽器裡。

### 要真的能上架、真的能收款，兩個都要開

```bash
# 第一個終端機：後端
cd server
cp .env.example .env    # 改 ADMIN_PASSWORD 跟 TOKEN_SECRET
npm install
npm run dev              # 預設跑在 :3000

# 第二個終端機：前端
cd ..
echo "VITE_API_BASE=http://localhost:3000" > .env.local
npm install
npm run dev
```

打開 http://localhost:5173/admin，用你在 `server/.env` 設的密碼登入，這時候加的商品是真的存在 `server/products.json`，重開伺服器也還在，而且首頁 `/` 和商店頁 `/shop` 會立刻顯示。

---

## 結構

```
src/
  main.jsx  App.jsx  styles.css
  data/catalog.js       實體商品分類與預覽商品
  lib/
    cart.jsx             購物袋
    api.js               結帳 API
    products.js          商品資料與後台編輯
    adminApi.js          後台登入與訂單管理
  components/
    ProductCard.jsx  CartDrawer.jsx  AnnouncementModal.jsx
  pages/
    Home.jsx  Shop.jsx  ProductDetail.jsx
    Admin.jsx  CheckoutResult.jsx
    Articles.jsx  ArticleDetail.jsx

server/
  index.js              商品、文章、付款通知與訂單管理
  store.js             商品資料
  orders.js            訂單資料
  checkout.js          價格與配送資料驗證
  lib/
    pricing.js          商品小計與運費
    ecpay.js            綠界付款表單與通知驗證
    line.js             LINE 訂單通知
    email.js            Resend 訂單確認信
```

---

## 上架新商品

1. 打開 `/admin`
2. 輸入密碼登入
3. 「+ 新增商品」，可以先傳一張展示圖（手機拍的照片直接用，會自動壓縮），再填名稱、價格、庫存、一句話介紹、規格（最多三行）
4. 沒傳圖的話會用 emoji 圓標代替，兩種都支援，不強制一定要有照片
5. 存檔後首頁跟商店頁立刻看得到，客人馬上買得到

編輯、下架也在同一頁，卡片右下角有「編輯」跟「下架」。換照片時舊檔案會自動清掉，不會留垃圾檔案。

### DEMO 模式的限制（沒接後端時）

後台一樣能用，但資料存在你這台裝置的瀏覽器 localStorage 裡：
- 換一台電腦、換一個瀏覽器都看不到你加的東西
- 客人在他們的裝置上，看到的永遠是種子資料那三件
- 清瀏覽器資料會把你加的商品清掉
- 照片是直接存整包 base64 在 localStorage，瀏覽器通常有 5–10MB 的總容量限制，這模式下别傳太多張

這模式只適合你自己先熟悉介面。**要讓客人真的看到新商品，一定要把 `VITE_API_BASE` 指到部署好的 `server/`。**

---

## 商品資料存在哪、多可靠

`server/products.json` 是一個檔案，重開伺服器資料還在，但如果部署在**檔案系統會重建的平台**（多數 serverless 環境，例如 Vercel Functions），每次重新部署可能被清空。

**商品照片存在 `server/uploads/` 資料夾**，不是塞進 JSON 檔案裡——這樣商品清單 API 回應才不會越養越肥。跟 `products.json` 一樣的限制：檔案系統會重建的平台上，照片可能在重新部署時消失。Railway 的持久磁碟兩個都撐得住。單張圖片上限 5MB（前端已經先壓縮過，正常不會逼近這個數字）。

Railway、Render 這類有持久磁碟的平台沒有這個問題。

如果之後量大了想換成真的資料庫，只要照著 `server/store.js` 的介面重寫（`list / get / create / update / remove`），上面的 `index.js` 完全不用動。

---

## 購物袋與結帳

實體商品需填收件資料。運費 NT$80，商品小計滿 NT$2,000 免運。後端會重算價格與運費，並檢查商品是否仍可購買。

| 端點 | 用途 |
|---|---|
| `POST /api/checkout` | 建立訂單並產生目前金流付款表單 |
| `POST /api/ecpay/notify` | 接收綠界付款通知 |
| `POST /api/ecpay/result` | 導回商店的付款結果頁 |
| `POST /api/newebpay/notify` | 接收藍新 MPG 付款通知 |
| `POST /api/newebpay/return` | 驗證付款導回資料並導回商店 |

### 藍新金流（NewebPay MPG）

付款方式由 Railway 後端環境變數選擇，不在網站頁面裡填金鑰。先到藍新會員專區取得商店代號與 API Hash Key、Hash IV，再把以下變數加到 Railway：

```env
PAYMENT_PROVIDER=newebpay
NEWEBPAY_MERCHANT_ID=
NEWEBPAY_HASH_KEY=
NEWEBPAY_HASH_IV=
NEWEBPAY_SANDBOX=true
```

先用藍新測試商店與測試站完成一筆付款，確認網站訂單改為已付款、訂單確認信送出，再把藍新正式商店憑證放入正式環境並設定 `NEWEBPAY_SANDBOX=false`。信用卡一次付清需在藍新商店啟用。商店代號、Hash Key、Hash IV 不要貼到對話或寫入程式碼。

新版 MPG 會將交易欄位以 AES-256-CBC 加密成 `TradeInfo`，並用 SHA256 產生 `TradeSha`。後端驗證簽章、解密通知，並核對商店代號、訂單、金額及交易序號後才標記已付款。付款通知走 `/api/newebpay/notify`；付款頁導回走 `/api/newebpay/return`，不會代替背景通知確認付款。

切換後，保留原本的 `ECPAY_MERCHANT_ID`、`ECPAY_HASH_KEY`、`ECPAY_HASH_IV` 和 `ECPAY_SANDBOX`，直到綠界舊待付款訂單不再需要回呼。既有已付款訂單留在原訂單紀錄，不會重建或刪除。

藍新官方文件：[API 文件下載](https://www.newebpay.com/website/Page/content/download_api)（線上交易 MPG 技術串接手冊）。

網站另提供「藍新超商店到店」配送。客人在藍新頁面選擇 7-ELEVEN、全家、萊爾富或 OK mart 門市，以信用卡完成付款；付款成功後後端建立取貨不付款的寄件單，後台可取得超商寄件代碼。啟用前請在藍新會員專區的「商店管理 / 商店資料設定 / 物流設定」啟用 C2C 店到店，並在帳務中心存入物流預付費用；這項配送沿用上述 `NEWEBPAY_MERCHANT_ID`、`NEWEBPAY_HASH_KEY`、`NEWEBPAY_HASH_IV` 與 `NEWEBPAY_SANDBOX`，不需新增 Railway 變數。物流訂單金額上限 NT$20,000。

### 綠界金流（ECPay；舊訂單通知相容）

只有 `PAYMENT_PROVIDER=ecpay` 時，新訂單才會走綠界。切換到藍新後，保留這些設定供舊訂單回呼驗證。

三個環境變數一到手，填進 `server/.env` 就是上線，不用改任何程式碼：

```
ECPAY_MERCHANT_ID=
ECPAY_HASH_KEY=
ECPAY_HASH_IV=
ECPAY_SANDBOX=true    # 正式上線前改成 false
```

**還沒有帳號也能先測完整流程**——綠界公開發布的測試特店帳號，每份官方教學跟 SDK 都在用這組：

```
ECPAY_MERCHANT_ID=2000132
ECPAY_HASH_KEY=5294y06JbISpM5x9
ECPAY_HASH_IV=v77hoKGq4kWxNNIS
```

只能在 `ECPAY_SANDBOX=true` 用，走的是綠界的測試環境，不會有真的金流。填上這組就能把「加入購物車 → 結帳 → 導去綠界付款頁 → 付款完成 → 訂單顯示已付款」整條路走一遍。正式營業前換成你自己申請到的正式金鑰即可。

也可以在 [vendor.ecpay.com.tw](https://vendor.ecpay.com.tw) 後台「系統開發 → 系統介接測試」申請你專屬的沙盒帳號，效果一樣，只是不用共用那組公開的。

**運作方式**：

1. `/api/checkout` 收到訂單後，把交易欄位依綠界規定的方式排序、算出 `CheckMacValue` 檢查碼，組成一個會自動送出的表單，導去綠界的付款頁
2. 使用者刷卡完成後，綠界會從**伺服器**直接打 `/api/ecpay/notify`（這支的正式名稱其實是 `ReturnURL`，命名容易誤會——它不是瀏覽器會經過的地方）；這裡驗證檢查碼、把訂單標記為已付款，並寄出訂單確認信
3. 使用者的**瀏覽器**另外被導回 `/api/ecpay/result`，這支只負責顯示「謝謝購買」，真正算數的是第 2 步

**金鑰只能放後端。** 前端這包完全不碰 HashKey/HashIV。

**CheckMacValue 是最容易出錯的地方。** 綠界自己也把它列為技術問題第一名——通常是 URL Encode 規則沒對齊 .NET 標準造成的（空白該轉 `+` 不是 `%20`，`~` 跟 `'` 這兩個字元 .NET 會編碼、多數語言預設不會）。`server/lib/ecpay.js` 裡已經處理了這些差異，並附了 `selfTest()` 可以直接跑：

```bash
cd server
node -e "import('./lib/ecpay.js').then(m => console.log(m.selfTest()))"
```

跑出來 `verifies: true`、`rejectsTampered: true` 就代表加密邏輯本身沒問題。真正跟綠界對不對得上，還是要接上金鑰實際跑一次才能確定。

**本機測試 webhook 收不到怎麼辦**：綠界的伺服器連不到 `http://localhost`，本機開發如果要真的收到 `/api/ecpay/notify` 的通知，需要用 [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) 之類的工具開一個對外網址，把 `BACKEND_URL` 設成那個網址。部署到 Railway 之後就不需要這個，因為那本來就是對外網址。

### 寄信（Resend）

付款成功後寄出訂單確認信，內含訂單編號、金額及收件資料。

設定：

```
RESEND_API_KEY=          # resend.com 註冊後拿
RESEND_FROM=AuraPlayground <noreply@auraplayground.com>
```

**寄件網域要先在 Resend 後台驗證**。還沒驗證前預設會用 `onboarding@resend.dev`，但那個只能寄給你自己註冊的信箱，客人收不到——正式上線前一定要驗證自己的網域。

免費方案每月 3000 封、**每天上限 100 封**。一般訂單量夠用，但如果做活動一天可能超過 100 筆訂單，要先升級方案，不然當天後面的信會寄不出去。

付款確認後會交由 Resend 寄信。暫時性錯誤會用同一寄送識別碼重試一次。

---

### LINE 新訂單通知（選用）

付款成功後可以推一則訊息到你的 LINE，不用另外開頁面看有沒有新訂單。用的是 LINE **Messaging API**，不是舊的 LINE Notify——那個已經在 2025/3/31 終止服務了，現在唯一的正規做法是官方帳號 + Messaging API。

**設定步驟**：

1. 去 [developers.line.biz](https://developers.line.biz) 建一個 Provider，底下開一個 **Messaging API** 頻道（免費）
2. 頻道設定裡拿到 **Channel Access Token**（長期有效那種）
3. 用手機掃頻道的 QR code，加這個官方帳號好友
4. 填進 `server/.env`：

```
LINE_CHANNEL_ACCESS_TOKEN=你拿到的 token
LINE_TARGET_ID=            # 留空就好，見下方說明
```

**`LINE_TARGET_ID` 留空的話**，系統會用 broadcast（廣播給這個官方帳號的所有好友）——一人商店只要自己加好友，效果跟指定推播一樣，還省了去查自己 `userId` 的步驟。之後如果想只推給特定一個人或一個群組，才需要填這個欄位。

**這個功能刻意設計成「壞了也不影響訂單」**：`server/lib/line.js` 的 `notify()` 內部自己接住所有錯誤（沒設定、token 失效、LINE 服務打不通），永遠不會讓呼叫端跟著出錯——訂單該怎麼處理還是怎麼處理，你頂多是這次沒收到通知，不會因為 LINE 掛了就導致訂單處理失敗。

Messaging API 每月有一定的免費推播則數，一人商店的訂單量通常用不到超額。

**回覆指令：打「匯總」查過去 2 小時的訂單。** 這是另一個方向的功能——上面是「系統推訊息給你」，這個是「你傳訊息給系統，它回你」，需要多一步設定：

1. 在同一個 Messaging API 頻道設定裡，另外拿一組 **Channel Secret**（不是 Access Token，是不同的東西，專門用來驗證 webhook 請求真的是 LINE 送來的）
2. 填進 `server/.env`：`LINE_CHANNEL_SECRET=你拿到的 secret`
3. 頻道設定的 **Webhook URL** 填 `https://你的後端網址/api/line/webhook`，開啟「Use webhook」
4. 部署後，在 LINE 裡對這個官方帳號打「匯總」或「彙總」，會收到過去 2 小時的訂單數跟總收入

想改成別的時間範圍（例如改成過去 24 小時），改 `server/index.js` 裡 `/api/line/webhook` 那段的 `const hours = 2` 即可。

**這支端點會驗證簽章，拒絕不是 LINE 送來的請求**——`/api/line/webhook` 是公開網址，沒有驗證的話任何人都能打假訊息進來冒充新訂單資料。驗證用的是 `x-line-signature` header 加上 `LINE_CHANNEL_SECRET` 算出來的 HMAC，對不上直接回 401。

```bash
cd server
node -e "import('./lib/line.js').then(m => console.log(m.formatSummary({count:52,total:44200}, 2)))"
```

---

### 實體商品分類

實體商品分成兩類，各有自己的頁面：

| 分類 | 網址 | 目前商品 |
|---|---|---|
| 水晶 Crystal | `/shop` | 月相手鍊 |
| 能量選物 Selected | `/selected` | 淨化白鼠尾草、手抄祈願筆記本 |

兩頁共用 `src/pages/Shop.jsx` 這一支，靠 `categoryKey` 決定顯示哪一類，不用為每個分類各寫一頁。要再開新分類，改 `src/data/catalog.js` 的 `CATEGORIES` 陣列，再去 `App.jsx` 加一條路由就好。

後台上架商品時可以選分類，商品列表也會顯示每件商品屬於哪一類。

**沒有 `category` 欄位的舊商品會自動當成「水晶」**——之前從後台上架的商品不會因為多了分類就從頁面上消失。

導覽列的分頁名稱滑鼠移上去會淡出換成英文（水晶 → Crystal），手機版側邊選單維持中文不做這個效果，因為手機沒有滑鼠停留這個動作。

---

### 首頁分類與售完提示

**首頁橫幅**：只有首頁的橫幅是滿版寬度、尖角、上下間距縮小（`.hero-full` 這個修飾 class）。其他頁面使用圓角 `.hero`。

**分類橫向列**：首頁改成一個分類一列，各展示到 5 件商品（不到 5 件就顯示現有的，不會硬湊數）。`src/pages/Home.jsx` 用 `CATEGORIES` 這個清單自動產生每個分類的區塊，之後加新分類不用改這支檔案。橫向排列用 `.hrow`，超過螢幕寬度會左右滑動，不會擠爆版面。


**售完覆蓋層**：後台商品編輯多了「手動標成售完」的獨立開關，跟庫存數字分開——庫存還有也能先標成售完（例如想先下架但不刪商品）。畫面上任一條件成立（手動標記或庫存 0）就會在商品圖上疊一層半透明白色遮罩，中間一個白框白字的「售完」徽章。判斷邏輯在 `ProductCard.jsx`：`p.soldOut === true || p.stock === 0`。

---

### 資料持久保存（Railway Volume）

**這個非常重要，正式營運前一定要設定。** 詳細步驟見 `server/README-VOLUME.md`，這裡只講重點。

Railway 每次重新部署都是整個容器重建，後台上傳的圖片、改過的文字，如果沒有掛 Volume，**每次重新部署都會消失**。所有資料存取（`store.js`、`orders.js`、`entitlements.js`、`subscriptions.js`、`discountCodes.js`、`announcement.js`、`articles.js`、`skillOverrides.js`）都統一透過 `server/lib/dataDir.js` 決定路徑：

```
RAILWAY_VOLUME_MOUNT_PATH 環境變數 → 有掛 Volume 用這個路徑
沒有的話                          → 退回 server/ 目錄本身（本機開發的行為，跟以前一樣）
```

Railway 掛 Volume 時會自動注入 `RAILWAY_VOLUME_MOUNT_PATH`，不用手動設定任何環境變數。**測過完整流程**：掛 Volume → 上傳圖片、改後台內容 → 模擬整個容器重建（清空 server/ 底下所有資料檔跟 uploads/）→ 重新啟動 → 商品、圖片檔案本身、文章全部還在。

沒掛 Volume 不會報錯，只是退回目前的行為（重新部署會清空）——所以看到這段說明不用緊張，接不接、什麼時候接都可以，先確認商店運作正常再處理也沒關係。

---

### 水晶脈輪篩選

水晶頁（`/shop`）有七大脈輪的篩選器，後台上架/編輯商品時可以複選對應的脈輪（一件水晶常常對應不只一個）。

**七大脈輪清單定義在 `src/data/catalog.js` 的 `CHAKRAS`**，包含 key、中英文名稱、代表色。後端 `server/store.js` 刻意**沒有**從這裡匯入，而是自己獨立定義一份合法的脈輪代碼清單——後端跟前端是分開部署的兩個東西（Railway 的 Root Directory 設成 `server`，部署環境裡沒有 `src/` 這個資料夾），跨過去 import 在本機測試會過，上線會直接找不到檔案壞掉。這跟 `lib/toolRunner.js` 的 `SKILL_ID_MAP` 是同一個道理。

**篩選邏輯是「符合其中任一個」，不是「同時符合全部」**：選了海底輪+心輪，篩出來的是這兩個裡面沾到邊的水晶，不是要求兩個都對應到的水晶。這個判斷比較符合「我想找跟這幾個脈輪有關的東西」的直覺。

**脈輪篩選器只出現在水晶分類頁**，能量選物（鼠尾草、筆記本之類）沒有這個概念，篩選器出現在那頁會讓人誤以為每件商品都該有脈輪標籤。商品詳細頁會顯示這件商品標記的脈輪標籤，不然篩選出來的資料客人進到商品頁反而看不到。

**做的時候抓到一個既有的 bug（不是這次新增的）**：商品編號 `slugId()` 純靠 `Date.now()` 產生，快速連續建立多個商品時如果剛好落在同一毫秒，會拿到重複編號，導致後面的建立請求失敗。這個問題在我測試脈輪驗證邏輯（連續呼叫五次 `create()`）時被踩到，已經補上隨機碼修好，前端 DEMO 模式的對應邏輯也一併修正。

---

### 首頁浮動按鈕、文章外部連結

後台新增「外部連結」區塊，可以填 LINE 官方帳號、Instagram、方格子（vocus）部落格三個網址。**留空的話對應的按鈕/連結就不顯示**：

- LINE、IG 填了才會出現在購物袋按鈕正上方的浮動按鈕（`src/App.jsx` 的 `SocialFabs`）
- 方格子填了才會出現在文章列表頁最上面跟最下面

網址格式有檢查，隨便打會被擋（要 `http://` 或 `https://` 開頭）。

---

### 一列顯示幾件商品

商品列表頁（水晶、能量選物）右上角有三個按鈕，可以切換一列顯示 3、4、5 件。存在瀏覽器的 `localStorage`，切一次全站記得，不用每頁重選。**只在桌機生效**——手機版固定兩欄，五欄擠在手機螢幕上字會小到看不清楚，切換鈕在窄螢幕會自動隱藏（`.gridcols` 的 `max-width:719px` 規則）。

實作在 `src/lib/gridPrefs.jsx`，用 CSS 自訂屬性 `--pgrid-cols` 控制欄數，比每個頁面各自管理欄數乾淨。

---

### 商品輪播圖

商品詳細頁可以顯示多張圖輪播，不是只有一張靜態圖。後台編輯商品時多了「輪播圖」區塊，一次加一張、可以個別刪除。

**輪播圖跟卡片用的主圖/第二張圖是分開管理的**：主圖、第二張圖是給商品列表卡片 hover 換圖用的（見上面「商品展示圖」那段），輪播圖是給進到商品詳細頁後看更多角度用的。詳細頁實際顯示的圖片清單是「主圖 + 輪播圖」接在一起，只有主圖時輪播會自動退化成單張顯示，不用另外判斷要不要顯示切換箭頭。

**做的時候抓到一個真的會讓照片消失的 bug**：一次連續上傳好幾張輪播圖時，檔名只靠時間戳記（精度到毫秒）加商品編號組成，如果兩次上傳剛好落在同一毫秒內，後面的檔案會直接覆蓋前面的，導致你以為上傳了三張、實際上只剩一張。已經修好——檔名現在多加一段隨機碼，就算同一毫秒呼叫也不會撞。測過快速連續上傳三張，確認三個檔案都完整保留、路徑互不相同。

商品刪除時，輪播圖的實體檔案也會一併清掉，不會留下沒人指到的孤兒檔案。

---

### 文章

`/articles` 是公開的文章列表，`/article/:id` 是內頁。後台的「文章」區塊可以直接打字發文——標題、分類標籤、封面圖、內文，內文空一行就是分段。

**草稿與發布分開**：存成草稿的文章只有後台看得到，公開列表跟內頁都拿不到（直接打網址也是 404），寫到一半可以先存起來不怕被看到。按「發布」才會公開。

**發布時間只記第一次**：已發布的文章再編輯不會把發布日期往後推，列表排序才不會因為改錯字就整個亂掉。

**內文是純文字渲染**，不解析 HTML——後台輸入的東西直接當 HTML 渲染會有 XSS 風險，所以只做換行分段。

封面圖跟商品照片一樣存成實體檔案放 `uploads/`，文章資料裡只存路徑，換圖時舊檔會自動刪掉。

---

### 手機版選單與首頁公告

**漢堡選單**：畫面寬度小於 720px 時，頁首的橫向分頁會自動收進左上角的三條線按鈕，點下去從左側滑出側邊選單。桌機版維持原本的橫向分頁，不受影響。

**首頁公告彈窗**：訪客第一次進首頁會跳出來，關掉之後同一次瀏覽階段不會再跳（用 sessionStorage 記錄，關掉分頁就重置）。只在首頁跳，其他頁面不打擾。

內容可以在 `/admin` 後台的「首頁公告彈窗」區塊直接改——小標籤、標題、內文、按鈕文字跟連結都能編輯，也能整個關掉不顯示（關掉不會清空內容，下次活動要用再打開就好）。

後端連不上的時候會自動不跳彈窗，不會卡一個空白框在畫面上。

---

## 部署

1. Railway 後端的 Root Directory 設為 `server`，啟動指令為 `npm start`。正式服務掛上 Volume 保存訂單、商品資料和圖片。如果已有訂單或圖片，先備份現用資料並移到 Volume。確認 `/health` 回傳 `ok: true`。 [Railway Volume 設定](https://docs.railway.com/volumes)
2. Railway 設 `ADMIN_PASSWORD`、`TOKEN_SECRET`、`BACKEND_URL`（公開 HTTPS 後端網址）、`FRONTEND_URL`（付款後返回的商店網址）和 `CORS_ORIGIN`（所有會使用此後端的前端 origin，以逗號分隔）。Vercel 的對應環境設定 `VITE_API_BASE` 為該後端網址並重新建置。 [後端設定範本](server/.env.example)
3. 測試環境使用 `ECPAY_SANDBOX=true` 與綠界公開測試資料。用一筆測試信用卡訂單確認付款後回到 `/checkout/result`、綠界成功呼叫 `/api/ecpay/notify`，以及 `/admin` 顯示已付款。綠界廠商後台的「模擬付款」只確認通知可達，訂單會保留原付款狀態。 [綠界測試資訊](https://developers.ecpay.com.tw/2856/) · [付款通知規格](https://developers.ecpay.com.tw/2878/)
4. 正式環境在 Railway 設定正式的 `ECPAY_MERCHANT_ID`、`ECPAY_HASH_KEY`、`ECPAY_HASH_IV` 與 `ECPAY_SANDBOX=false`。部署後用取得同意的首筆正式交易核對綠界交易序號、網站訂單金額和付款狀態。切換前既有的待付款訂單如缺少後端計價明細，請在綠界廠商後台人工核對。 [綠界金流介接設定](https://support.ecpay.com.tw/28684/)
5. 在 Resend 驗證寄件網域，將 `RESEND_API_KEY` 與 `RESEND_FROM` 設在 Railway。用測試信箱確認信件送達。重新部署後，再以同一筆測試訂單和商品圖片確認 Volume 中的資料仍可讀取。 [Resend 網域驗證](https://resend.com/blog/new-domain-verification-experience)

`npm run build` 驗證前端建置，`npm --prefix server test` 驗證本機結帳、付款通知、訂單確認信與後台出貨。這兩項檢查可在設定正式金鑰之前執行。
