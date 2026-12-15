import { WorkerEntrypoint } from 'cloudflare:workers';
import { get, tagsList, publicTagsCachePath } from '../data.js';
import { attachPublicReading } from '../reading-format.js';
import { recommendBookmarkForPublishedNote } from '../note-publish.js';
import { bookmarkArticleHtml, bookmarkPermalink } from '../public-content.js';

import worker from '../index.js';

export default worker;

// Only this entrypoint participates in Workers Cache. The default handler
// remains uncached, so authenticated APIs, mutable state and static passthrough
// requests cannot accidentally be cached.
export class PublicCache extends WorkerEntrypoint {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === publicTagsCachePath && !url.search) {
      return new Response(JSON.stringify(await tagsList(this.env.DB)), {headers:{
        'Content-Type':'application/json; charset=utf-8',
        'Cache-Control':'public, max-age=0, s-maxage=3600',
        'Cache-Tag':'blog-bookmarks-public'
      }});
    }
    const response = await worker.fetch(request, this.env, this.ctx, true);
    const type = response.headers.get('Content-Type') || '';
    // Cache only public HTML/XML and validated canonical public redirects.
    // Private preview, arbitrary errors, JSON APIs and auth redirects stay uncached.
    const location = response.headers.get('Location');
    const redirect = response.status === 308 && location &&
      location.startsWith(url.origin + '/bookmarks/') &&
      /^\/bookmarks\/[a-z0-9-]{1,100}\/$/.test(new URL(location).pathname);
    if (!redirect && (response.status !== 200 || !/(text\/html|\/xml|\+xml)/i.test(type))) return response;
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'public, max-age=0, s-maxage=' + (redirect || /^\/bookmarks\/[a-z0-9-]{1,100}\/$/.test(url.pathname) ? 3600 : 300));
    headers.set('Cache-Tag', 'blog-bookmarks-public');
    return new Response(response.body, {status:response.status,headers});
  }

  async purgePublic() {
    const result = await this.ctx.cache.purge({ purgeEverything: true });
    if (!result.success) throw new Error('Bookmark Workers Cache purge failed: ' + JSON.stringify(result.errors || []));
    return true;
  }
}

export class NoteEditor extends WorkerEntrypoint {
  async recommendForPublishedNote(id) {
    const result = await recommendBookmarkForPublishedNote(this.env, id);
    if (result.changed) await this.invalidatePublic();
    return result;
  }

  // Called by Notes and by the local Bookmarks gateway after a mutation.
  async invalidatePublic() {
    return this.ctx.exports.PublicCache.purgePublic();
  }

  async previewBookmark(id) {
    const item = await get(this.env.DB, id, true);
    if (!item) return null;
    const tags = await tagsList(this.env.DB, true);
    return bookmarkArticleHtml((await attachPublicReading(this.env.DB,[item]))[0], tags, '', bookmarkPermalink(item));
  }
}
