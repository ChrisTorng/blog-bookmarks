## 架構分工（2026-11-05）

本 repo 的 Cloudflare Worker 僅處理 `/bookmarks/api*`（D1／認證／API）和 `/bookmarks/feed.xml*`（RSS 資料）；`/bookmarks/`、`/bookmarks/admin/`、`/bookmarks/admin/quick/`、詳情頁與其 HTML/JS/CSS 由 `ChrisTorng/christorng.github.io` 的 GitHub Pages Action 發布。純 UI 修改只改主站，不部署 Worker。正式 D1 Migration 是獨立、一次性操作，`npm run deploy` 不會執行；CI 可初始化拋棄式本機資料庫作測試。歷史 UI 檔案僅供搬遷稽核參考，不是 Worker 執行入口。

# blog-bookmarks

Personal bookmark collection for <https://christorng.idv.tw/bookmarks/>. Cloudflare Worker + D1; manager at /bookmarks/admin/.

## Local development

From ../christorng.github.io, run `npm run start:all` to open all five services in separate terminal tabs. See the [main README](../christorng.github.io/README.md) for service relationships and troubleshooting.

To run only Bookmarks after setup:

```powershell
npm run db:migrate
npm run dev
```

The Worker listens on 127.0.0.1:8788. Browse through http://localhost:3000/bookmarks/ or /bookmarks/admin/; the main site supplies the public page shell. Sign in with LOCAL_ADMIN_TOKEN from .dev.vars. Local data lives in .wrangler/state/.

For manual first-time setup: run `npm ci`, copy .dev.vars.example to .dev.vars, and replace the token placeholder with a random value. Preserve an existing .dev.vars. The main launcher handles setup and token generation automatically.

## Behavior and integration

- On BetaCat, the Blog Bookmarks userscript menu links to the Blog admin hub and each existing protected author tool. These commands open a new tab; Cloudflare Access still handles sign-in.

- States: 0 unread/private, 1 read/private, 2 public, 3 recommended/public.
- New bookmarks are private. URLs are deduplicated; fragments are ignored.
- Public RSS: /bookmarks/feed.xml. Tags and database are independent of Notes.
- **Write note** opens the Notes editor with a bookmark reference. Notes must also be running.
- The manager generates a separate Tampermonkey ingest token. The userscript is under tampermonkey/; this token is distinct from the local admin token.
- **Tampermonkey 安裝與更新**：直接開啟 [Blog Bookmarks.user.js](https://raw.githubusercontent.com/ChrisTorng/blog-bookmarks/main/tampermonkey/BlogBookmarks.user.js)，使用 Tampermonkey 安裝。腳本 metadata 的 `@updateURL` 與 `@downloadURL` 均指向這個 Raw URL。
- **圖片回傳**：快速書籤管理開啟圖片網址後，先用 Image Text OCR 的「譯」辨識，再按綠色「回傳圖片辨識文字」。只回傳辨識文字，不傳送圖檔，也不會自動公開書籤。
- **任意網頁一鍵公開（0.5.62）**：左上角 `?` 初始不查詢，點一次背景查詢、必要時擷取正文、摘要及分類，公開前顯示空心圓、公開後顯示實心圓及摘要、縮圖。已公開／推薦直接檢視；失敗顯示 `!`，可重試。精讀摘要仍可手動產生。
- **暫時除錯停用（0.5.61 起）**：可從 Web Diagnostics 的腳本除錯設定取消勾選 Blog Bookmarks，再套用並重整。僅限此分頁及網址，不修改 Tampermonkey 的永久啟用狀態。
- 目前只在 `hackernews.betacat.io` 注入；收藏星號不佔版面高度：收合時位於標題右下，展開時在文章範圍內貼螢幕右側，於手機以固定螢幕高度校正 Edge 工具列顯隱造成的位移。收合／展開、日期導覽、已讀、熱度高亮、外部連結背景分頁與手機圖片排版均由 `BlogBookmarks.user.js` 維護。
- 點 BetaCats 文章標題會開啟文章並加入未讀收藏。書籤儲存失敗時，上、下方各顯示一則提示及筆數，中央只顯示目前文章的提示。點提示回到該文章，按 × 可逐則關閉。
- **英文原始標題**：TM 於 `document-start` 即監聽文章 DOM、以 URL 暫存初始英文標題，並於頁面載入時向 BetaCat **僅請求一次**原始 HTML 作為備援。按星號時直接讀取記憶體，不會重新下載、等待或抓目標文章；其 `@connect` 僅允許 `christorng.idv.tw`。
- 按星號儲存只使用已截取的文章標題與現有 DOM；Client 及 Worker 都不會在收藏後補抓 BetaCat 或目標文章。標題抓取失敗時使用目前顯示的標題備援，書籤仍可儲存；不會變更原始 URL、Redirect 規則或已存在書籤。不需要 D1 Migration。
- 使用前於後台登入後按「產生 Tampermonkey Token」，複製一次性 Token，並在 BetaCat 頁面右下角的 **Bookmarks 設定** 貼入。
- 後台預設未讀；點原文後保留待決策項目，勾公開／推薦會即時儲存，按「完成，下一筆」才移出目前清單。若不分享，按「保留私人・完成」。
- 公開列表使用公開或推薦的設定時間；原始加入時間仍保留供後台管理。

- Public pages use the main site's /notes-shell/. Worker pages require full-page navigation.

## Production CI/CD

`Deploy Bookmarks Worker` runs on main-branch Worker source/config changes and can also be started manually from GitHub Actions. It installs locked dependencies, runs `npm run check`, dry-runs the Worker build, deploys via Wrangler, and checks the public bookmark and RSS routes. Database migrations are intentionally separate and are never applied by this workflow. The GitHub Pages frontend is unchanged.

Configure repository Actions secret `CLOUDFLARE_API_TOKEN` (minimum privileges for this Worker's deployment) and either secret or repository variable `CLOUDFLARE_ACCOUNT_ID`. Never commit credentials or paste them into chat. If credentials are missing, deployment fails explicitly rather than reporting success. Use the workflow run and deploy step logs to verify deployment. Prefer GitHub Actions for repeatable builds, deployment and verification; use Cloudflare API directly only for operations not covered by the pipeline.

## Checks and deployment

```powershell
npm run check
```

`npm run build:ui` embeds public/bookmarks/admin.js and admin.css in src/ui-assets.js; dev and deploy run it automatically. Commit the generated file when changing the UI.

Production Worker and D1: blog-bookmarks; routes and Access settings: wrangler.jsonc. Admin pages/API require Cloudflare Access; ACCESS_ALLOWED_EMAIL is a Worker secret. Deploy with `npm run deploy`; apply new production migrations separately with `npx wrangler d1 migrations apply DB --remote`.

## Metadata repair

Use the admin-only `POST /bookmarks/api/admin/enrich` endpoint with JSON `{ "id": "<bookmark UUID>" }` to preview verified source metadata. Include `"apply": true` to fill missing English titles or replace an invalid summary using a validated source description. Searches require matching source URLs; never substitute merely similar search results. This is separate from the Tampermonkey star-click path.

## 快速處理後台

- `/bookmarks/admin/quick/`：與既有完整管理後台並存，預設最近已決定 3 筆與待決定 3 筆，可切換 5+5 或 10+10；開頁定位第一筆待決定。
- 右側分類依使用頻率排序，可複選；公開與推薦強制至少一個分類（伺服器也驗證），不公開不需要分類。
- 待處理不分已讀／未讀，依加入時間由舊至新排序；僅在決定不公開、公開或推薦後才離開佇列。處理後焦點移至下一筆，預載待處理項目補位，固定顯示剩餘待決定筆數。
- 快速處理只顯示中文標題、完整摘要與加入時間；點標題以新分頁開原文，既有搜尋、篩選、編輯仍在 `/bookmarks/admin/`。
- 不新增 Migration；最近已處理依 `updated_at` 排序（包含決策更改與分類修改），確保回頭修正的書籤也會排在最近。


## 自動分類（2026-11-11）

新增書籤時，無論管理後台或 Tampermonkey ingest API，Worker 會根據原始標題、中文標題、摘要及網址路徑呼叫免費 Workers AI `@cf/google/gemma-4-26b-a4b-it`。
- 只從 D1 `tags` 現有分類選擇最多三個標籤，採用穩定的 tag id 與版本化定義；不會自行產生分類。
- 原有手動選的標籤保留，AI 建議採附加方式；非必要不加通用 Tech/World。
- 不在收藏時重新抓取網頁，無效摘要（登入、驗證、封鎖等）不送給模型。
- 若 Workers AI 暫時失敗，保留原手動標籤；沒有任何可用標籤時使用 `default` 佔位，供之後重新檢視。
- 既有網址不再執行推論、不重設分類，後台手動覆寫標籤亦不會受到自動分類影響。
- 需要 `wrangler.jsonc` 的 `ai.binding=AI` 隨 Worker 一起部署；`npm run check` 包含解析與合併分類的單元測試。


### BetaCats Userscript 維護歸屬（2026-11-23）

BetaCats 專屬的日期導覽／最新頁載入時間、已讀／收合、相對熱度、手機圖片、外部文章背景分頁及書籤星號集中到本 Repo 的 `tampermonkey/BlogBookmarks.user.js`。通用新分頁與其他網站自動開頁仍由 `TampermonkeyScripts` 維護。額外的浮動圓形日期箭頭會隱藏，原有文字日期連結保留。

**升級：** 更新 BlogBookmarks 與 TampermonkeyScripts 的 AutoOpenNewArticles、ArticlesExternalNewTab，並停用原 BetterMobileView。不同 Tampermonkey 腳本的 GM 儲存空間彼此隔離，舊版的 BetaCats 已讀／最新頁載入時間無法自動帶到新版。


### Floating controls — 2026-12-01

Collapsed page bookmarks and BetaCats edge controls slide away on forward scrolling and return on reverse scrolling. All per-article bookmark stars, including the fixed right-center position, keep their original positioning and visibility; open panels stay available. The BetaCats collapse button reserves the lower-left diagnostic report slot, while dragging still overrides the default. Update BlogBookmarks to 0.5.42.

## License

The original software and documentation authored for this repository are licensed under the [MIT License](LICENSE). Third-party code, dependencies, models, datasets, taxonomic data, images, media, tutorial materials, and other content retain their own licenses and are not relicensed by this notice. User content, private records, credentials and personal data are not included in this license grant.
