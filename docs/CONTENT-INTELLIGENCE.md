# Content Intelligence — upgrade deployment and verification

This is an additive module, not a replacement for the original Marketing screen. Existing properties, leads, property-linked posts, historic metrics and sync routes are untouched. The new tables capture posts whether linked to a property or not; the original property reports continue to work independently. This avoids altering foreign keys or inventing property associations.

## Deploy safely

1. Review the PR and run `npm ci`, `node --test server/tests/content-intelligence.test.js` and `npm run build -w client`. Back up Supabase's existing database before any production change.
2. In the original Supabase project, run `server/migrations/009-content-intelligence.sql` via SQL Editor with the existing database owner. It is additive, transactional and idempotent. It adds RLS without public policies and revokes anon/authenticated role access.
3. Set or update the existing Render backend secrets, never Vercel or GitHub. Keep `APP_PASSWORD` enabled.
   - `FB_PAGE_ID`: numeric Facebook Page ID.
   - `FB_PAGE_ACCESS_TOKEN`: preferred Page access token, securely generated with the existing Meta app. If not set, the new module attempts direct page-token lookup using existing `FB_ACCESS_TOKEN` (user token).
   - `IG_USER_ID`: Instagram professional account ID for Facebook Login.
   - `META_ACCESS_TOKEN`: existing Instagram Login token, or the Facebook Login token with instagram_basic and instagram_manage_insights and the correct Page asset grants.
   - `CONTENT_SYNC_ENABLED`: leave false until manual tests pass. Setting true schedules a capture at 07:00 Africa/Nairobi, newest 100 posts per platform plus account audience. Render Free sleeps, so guaranteed automatic daily collection requires an always-on host or a separately authorized scheduler. Page/user tokens must be managed and renewed in Render, not copied into chat or source control.
4. Merge and deploy Render backend first. Verify /api/health and login; then deploy the Vercel frontend. If the new tab is not usable, the existing app remains available. Revert the commit if needed; the additive tables can remain without affecting legacy routes.
5. Open Content Intelligence, run each platform sync; inspect counts, recent post captions and a known reel's views, reach, watch time and data gaps. Refresh each Instagram audience type and verify the returned values match Graph API Explorer. Repeat a sync to check same-day snapshots replace rather than duplicate. As the next day passes, the history chart should gain a new point.

## Scope and known limitations

- The module queries the account's posts/media using Graph API v25.0 and uses the returned cursor, one batch of five at a time. The manual browser sync caps at 1,000 posts per run; an interruption may leave a partial import. The API returns only content and metrics it makes available. This version does not backfill archived/deleted content, unpublished ads, stories, or reels missing from the Page posts edge. A dedicated Reel listing and resumable historical jobs are follow-up work.
- Per-post lifetime values and viewer counts are snapshots, not daily increments. The reach card is sum of per-post reach, never deduplicated account reach. Date filters refer to publication date. Cross-platform views and engagement definitions differ; computed interactions require the available major components and exclude unknown components.
- Facebook reel watch time by demographic group is shown only if the platform returns a populated value; the tested country value was empty. Instagram follower, reached, and engaged audience demographics are *account-level*, never individual post demographics. Small-audience error 3006 is saved as insufficient_audience. The current-month age/gender and country follower calls were verified in Explorer; reached/engaged and city depend on account and permission availability.
- Unknown metrics display a dash; no fabricated audience numbers. The UI may show no retention chart if Meta returns no numeric position/value pairs.
- Not yet integrated: TikTok, X, YouTube, paid ads, native export import, property attribution of unlinked posts, and guaranteed independent scheduled jobs.
- No token values or production database changes are committed with this upgrade.
