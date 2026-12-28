# 書籤動態轉址規則（2026-12-28）

`src/redirect.js` 是網站、RSS、郵件資料與管理介面的共同伺服器規則。它依原始 URL 計算目前的替代閱讀網址，不在每次瀏覽時向第三方探測可用性，也不改動資料庫或發布時間。

- X/Twitter status：第一順位 Lightbrd（`lightbrd.com`），Tampermonkey 共用箭頭第二順位 TwStalker。歷史 Nitter、舊檢視站及相同貼文的已存 reader URL 一律依現在的主要規則計算。早期把 Nitter 當原網址的紀錄仍保留原值，另給新的替代網址。X Articles 的 /i/article/ID 不等同貼文 ID；舊 reader 的這種網址只換回 X 的原生 Article 路徑，不推測其他鏡像有支援。
- UnWall 支援域名快照與 TampermonkeyScripts 3e71b271 同步；僅公開文章 HTTPS URL，不轉登入、帳戶、首頁或含敏感參數的 URL。既有 Archive.today / Wayback 未指定快照的推導網址依最新規則。
- Reddit 舊版、GitHub readme 參數、arXiv HTML 等原有轉換保留。
- 明確保存的固定 archive 快照（例如 archive.is 短 ID、Wayback 日期快照）及不屬於自動規則的手動替代網址不變。
- 新書籤只儲存原始 `url`；確定性衍生目標不必存 `redirect_url`，該欄保留非規則的固定替代網址。空白代表跟隨目前規則。舊紀錄在讀取時即解析，不批次改寫歷史。
- API 回傳 `preferred_url` 及有效的 `redirect_url`；管理端另有 `stored_redirect_url` 供保留讀取前原值。公開 API 不暴露該原值；兼容舊客戶端。新 viewer URL 依 X 貼文原始路徑查詢，避免重複收藏。
- 瀏覽器採經確認的規則；第三方讀取本身可能要求驗證或不可用，不能保證內容可讀。已寄出的郵件不可能修改其既有外部連結。

規則更新只需更改伺服器政策，管理端及新 RSS/郵件會取得新結果；Tampermonkey 的來源辨識保留已知檢視站識別，實際書籤選擇由伺服器定案。
