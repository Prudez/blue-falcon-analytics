// v25 read-only Meta API, tested independently of the legacy property-linked sync.
const version = "v25.0";
export const numberOrNull = v => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
const asId = v => {
  if (!/^\d+(?:_\d+)?$/.test(String(v ?? ""))) throw new Error("Invalid or missing Meta account/content ID.");
  return String(v);
};

export class GraphError extends Error {
  constructor(code, subcode, status) {
    super(code === 190 ? "Meta access token is invalid or expired. Update it in Render."
      : code === 3006 ? "Not enough people for demographic data."
      : code === 100 ? "Metric or field is unavailable."
      : code === 10 || code === 200 ? "Meta permission is missing."
      : "Meta API request failed.");
    this.code = code;
    this.subcode = subcode;
    this.status = status;
  }
}

export function graph(token, instagramLogin = false, fetcher = fetch) {
  if (!token) throw new Error("Meta credentials are not configured in Render.");
  const host = instagramLogin ? "graph.instagram.com" : "graph.facebook.com";
  return async (path, params = {}) => {
    const url = new URL(`https://${host}/${version}/${path}`);
    for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
    const res = await fetcher(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
    });
    let body;
    try { body = await res.json(); } catch { throw new GraphError(null, null, res.status); }
    if (!res.ok || body.error) throw new GraphError(body.error?.code, body.error?.error_subcode, res.status);
    return body;
  };
}

// All requests stay on the fixed Graph host; never follow a provider next URL or expose tokens.
export function nextCursor(body) {
  if (!body.paging?.next) return null;
  const cursor = body.paging?.cursors?.after;
  if (typeof cursor === "string" && cursor.length <= 4000) return cursor;
  throw new Error("Meta returned another page without a usable cursor.");
}
export function valuesByName(body) {
  return Object.fromEntries((body.data ?? []).filter(m => m.period === "lifetime" || !m.period)
    .map(m => [m.name, m.values?.[0]?.value ?? m.total_value?.value ?? null]));
}

async function metricGroup(get, path, names) {
  try {
    return valuesByName(await get(path, { metric: names.join(",") }));
  } catch (error) {
    if (![100,10,200].includes(error.code)) throw error;
    // One invalid metric must not discard all supported metrics.
    const entries = await Promise.all(names.map(async name => {
      try { return [name, valuesByName(await get(path, { metric: name }))[name] ?? null]; }
      catch (e) { if ([100,10,200].includes(e.code)) return [name, null]; throw e; }
    }));
    return Object.fromEntries(entries);
  }
}

export async function credentials(platform, env, makeGraph = graph) {
  if (platform === "facebook") {
    const id = asId(env.FB_PAGE_ID);
    if (env.FB_PAGE_ACCESS_TOKEN) return { id, get: makeGraph(env.FB_PAGE_ACCESS_TOKEN) };
    const get = makeGraph(env.FB_ACCESS_TOKEN);
    // Direct Page lookup works even where /me/accounts returns an empty array.
    const page = await get(id, { fields: "id,access_token" });
    if (!page.access_token) throw new Error("Facebook Page token unavailable. Configure FB_PAGE_ACCESS_TOKEN.");
    return { id, get: makeGraph(page.access_token) };
  }
  const token = env.META_ACCESS_TOKEN;
  const igLogin = token?.startsWith("IG") ?? false;
  const get = makeGraph(token, igLogin);
  if (!igLogin) return { id: asId(env.IG_USER_ID), get };
  const account = await get("me", { fields: "user_id,username" });
  return { id: asId(account.user_id ?? account.id), get };
}

export async function discover(platform, { id, get }, after) {
  const fields = platform === "facebook"
    ? "id,message,permalink_url,created_time,shares,reactions.summary(true).limit(0),comments.summary(true).limit(0),attachments{media_type,target}"
    : "id,caption,permalink,timestamp,media_type,media_product_type,like_count,comments_count";
  const path = `${id}/${platform === "facebook" ? "posts" : "media"}`;
  let body;
  try { body = await get(path, { fields, limit: 5, after }); }
  catch (e) {
    if (platform !== "facebook" || ![100,10,200].includes(e.code)) throw e;
    body = await get(path, { fields:"id,message,permalink_url,created_time",limit:5,after });
    // Optional engagement fields should not prevent discoverability.
    await Promise.all((body.data ?? []).map(async post=>{
      try { post.attachments=await get(`${asId(post.id)}/attachments`,{fields:"media_type,target"}); }
      catch (err) { if (![100,10,200].includes(err.code)) throw err; }
    }));
  }
  return { items: body.data ?? [], next: nextCursor(body) };
}

export function contentMetadata(platform, post) {
  const attachment = post.attachments?.data?.[0];
  const reel = platform === "facebook"
    ? /\/reels?\//i.test(attachment?.target?.url ?? post.permalink_url ?? "")
    : post.media_product_type === "REELS";
  const type = reel ? "REEL" : platform === "facebook"
    ? (attachment?.media_type ?? "POST").toUpperCase()
    : post.media_type ?? "UNKNOWN";
  const url = platform === "facebook" ? (reel ? attachment?.target?.url ?? post.permalink_url : post.permalink_url) : post.permalink;
  const permalink = /^https:\/\/(?:[a-z0-9-]+\.)?(?:facebook|instagram)\.com\//i.test(url ?? "") ? url : null;
  return { id: asId(post.id), type, permalink, caption: post.message ?? post.caption ?? null, publishedAt: post.created_time ?? post.timestamp ?? null, reelId: reel && platform === "facebook" && attachment?.target?.id ? asId(attachment.target.id) : null };
}

export async function postMetrics(platform, get, post, meta) {
  let metrics;
  if (platform === "facebook") {
    const m = await metricGroup(get, `${meta.id}/insights`, ["post_media_view","post_total_media_view_unique","post_reactions_by_type_total"]);
    metrics = {
      views: numberOrNull(m.post_media_view), reach: numberOrNull(m.post_total_media_view_unique),
      reactions: numberOrNull(post.reactions?.summary?.total_count),
      comments: numberOrNull(post.comments?.summary?.total_count), shares: numberOrNull(post.shares?.count),
      reactionTypes: m.post_reactions_by_type_total ?? null,
    };
    if (meta.type === "REEL" || meta.type === "VIDEO") {
      const t = await metricGroup(get, `${meta.id}/insights`, ["post_video_view_time","post_video_view_time_by_country_id","post_video_view_time_by_age_bucket_and_gender"]);
      metrics.totalWatchMs = numberOrNull(t.post_video_view_time);
      metrics.watchTimeByCountry = t.post_video_view_time_by_country_id ?? null;
      metrics.watchTimeByAgeGender = t.post_video_view_time_by_age_bucket_and_gender ?? null;
    }
    if (meta.reelId) {
      const r = await metricGroup(get, `${meta.reelId}/video_insights`, ["fb_reels_total_plays","post_video_avg_time_watched","post_video_retention_graph"]);
      metrics.plays = numberOrNull(r.fb_reels_total_plays);
      metrics.averageWatchMs = numberOrNull(r.post_video_avg_time_watched);
      metrics.retention = r.post_video_retention_graph ?? null;
    }
  } else {
    const m = await metricGroup(get, `${meta.id}/insights`, ["views","reach","likes","comments","shares","saved","total_interactions"]);
    metrics = {
      views: numberOrNull(m.views), reach: numberOrNull(m.reach),
      likes: numberOrNull(m.likes ?? post.like_count), comments: numberOrNull(m.comments ?? post.comments_count),
      shares: numberOrNull(m.shares), saves: numberOrNull(m.saved), interactions: numberOrNull(m.total_interactions),
    };
    if (meta.type === "REEL") {
      const r = await metricGroup(get, `${meta.id}/insights`, ["ig_reels_avg_watch_time","ig_reels_video_view_total_time"]);
      metrics.averageWatchMs = numberOrNull(r.ig_reels_avg_watch_time);
      metrics.totalWatchMs = numberOrNull(r.ig_reels_video_view_total_time);
    }
  }
  return metrics;
}

export async function audienceBreakdown(get, id, metric, breakdown, timeframe) {
  try {
    const body = await get(`${id}/insights`, { metric, period:"lifetime", metric_type:"total_value", breakdown, timeframe });
    const results = (body.data ?? []).flatMap(x => (x.total_value?.breakdowns ?? []).flatMap(b =>
      (b.results ?? []).map(r => ({ dimensions: Object.fromEntries((b.dimension_keys ?? []).map((k,i) => [k, r.dimension_values?.[i]])), count: numberOrNull(r.value) }))))
      .filter(r => r.count != null);
    return { status: results.length ? "available" : "not_returned", results };
  } catch (e) {
    if (e.code === 3006) return { status:"insufficient_audience", results:[] };
    if (e.code === 100 || e.code === 10 || e.code === 200) return { status:"unavailable", results:[] };
    throw e;
  }
}
