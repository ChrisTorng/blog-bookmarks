# blog-bookmarks

[ChrisTorng 學習天地的書籤](https://christorng.idv.tw/bookmarks/)：收集網頁、摘要、分類與推薦，支援公開列表、RSS、每日 Kit 電子報及後台管理。Cloudflare Worker / D1 提供資料服務，公開介面由 [主站](https://github.com/ChrisTorng/christorng.github.io) 維護。

## 使用

- [全部書籤](https://christorng.idv.tw/bookmarks/) · [RSS](https://christorng.idv.tw/bookmarks/feed.xml)
- [完整管理](https://christorng.idv.tw/bookmarks/admin/) · [快速管理](https://christorng.idv.tw/bookmarks/admin/quick/)（需 Cloudflare Access）。
- [安裝 Blog Bookmarks userscript](https://raw.githubusercontent.com/ChrisTorng/blog-bookmarks/main/tampermonkey/BlogBookmarks.user.js)：在後台產生 Tampermonkey Token，貼入腳本設定。網頁一鍵公開、已公開／推薦檢視、錯誤後前往管理；BetaCats 的日期導覽、收合、星號等亦由此腳本管理。
- 新書籤預設私人，網址去重；公開或推薦須至少一個分類。可手動更正摘要、分類與推薦狀態；首次公開時間不因編輯而更新。
- 圖片 OCR 只回傳辨識文字，不上傳原始圖片或自動公開。

## 開發

```powershell
npm ci
npm run db:migrate
npm run dev
npm run check
```

本機 Worker 使用 8788；由 `.dev.vars.example` 建立本機 Token，D1 資料位於 `.wrangler/state/`。正式 CI 部署 Worker、驗證公開頁及 RSS；D1 migration 必須分開確認。不提交 Token，管理 API 使用 Cloudflare Access。純 UI 修改在主站進行。

## 授權

The original software and documentation authored for this repository are licensed under the [MIT License](LICENSE). Third-party code, dependencies, models, datasets, taxonomic data, images, media, tutorial materials, and other content retain their own licenses and are not relicensed by this notice. User content, private records, credentials and personal data are not included in this license grant.
