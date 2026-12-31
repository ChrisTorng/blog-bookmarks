# Public Site And RSS Contract

This is the data/API/RSS backend for **blog-bookmarks**. The public website layout is owned by [ChrisTorng/christorng.github.io](https://github.com/ChrisTorng/christorng.github.io), particularly `components/bookmarks`, `components/notes` and `components/ListWithCategories.tsx`. Do not create a separate public visual design here. The Worker handles `/bookmarks/api/*`, `/bookmarks/feed.xml`, `/bookmarks/sitemap.xml` and `/bookmarks/<slug>/`; other paths are forwarded to the GitHub Pages origin. Administrative UI is exempt from public visual parity.

## Cross-repository consistency

- Before changing any public presentation, route, title, category, RSS convention or feed content, check the main site and [blog-notes](https://github.com/ChrisTorng/blog-notes) for their corresponding behavior and update all affected repositories together.
- Public desktop/mobile header, category sidebar and mobile selector, typography, spacing, colors, links, responsive breakpoints, accessible labels and item cards must use the main site's conventions. Inspect both desktop and narrow-screen layouts.
- On a list page, the visible heading is `書籤` or `{category} · 書籤`. The root category option is `所有書籤`; the visible RSS link is `所有書籤 RSS` or `{category} · 書籤 RSS`. The feed's XML channel title adds ` | ChrisTorng 學習天地` after the visible RSS label, matching the site's HTML document-title separator.
- RSS `<item><link>` and permalink GUID use `/bookmarks/<slug>/`; never point to the old query-string preview unless an unmigrated record is encountered. The RSS item's complete HTML contains the externally linked Chinese title, original English title, Markdown-rendered summary, website/source information, localized category tags and recommendation/date metadata. Escape XML/HTML and preserve permalink stability after initial slug allocation.
- Public API dates are Taiwan-local calendar dates, intentionally excluding private processing/reading time. Feed pubDates use a permanent globally allocated synthetic clock (`bookmark_rss_publications`) based on the first-publication order across all bookmarks, using minutes for ordinary same-day volume; never use a feed-local rank or expose real private timestamps. All, category and recommended feeds share each GUID's pubDate. Keep newest-first feed order and preserve the assigned time on edits, recommendations, unpublication, and new entries.

`src/views.js` is legacy, not the canonical public renderer. The public list is from `christorng.github.io/components/bookmarks/BookmarkPublicItem.tsx`; the permalink and RSS both use `src/public-content.js#bookmarkArticleHtml`. Any markup change must be mirrored and tested across all three. Never render public Markdown as plain escaped text or present an unlocalized tag label.

## Pull request completion preference
- For routine owner-requested changes, complete relevant tests and merge the PR into the default branch in the same work session. Do not leave a draft or open PR merely for an additional manual merge approval.
- If an automated check fails, a merge conflict exists, or a substantial safety/data-loss risk is unresolved, report the blocker instead of claiming a merge. State clearly when mobile/browser behavior has only synthetic-test coverage.

## Web Diagnostics compatibility

The Blog Bookmarks userscript participates in the shared [TampermonkeyScripts execution/version registry](https://github.com/ChrisTorng/TampermonkeyScripts/blob/main/scripts/userscript-registry.js). When the protocol changes, regenerate its wrapper from that canonical generator, increment the numeric @version, and run the userscript tests. Keep registration before all feature startup; temporary isolation must remain per tab and exact URL, apply on reload, and preserve version reporting even while gated. Do not add permanent exclusions through this diagnostic mechanism.
