import { credentials, discover, contentMetadata, postMetrics, audienceBreakdown, GraphError } from "./meta.js";
import { z } from "zod";
import cron from "node-cron";

const platform = z.enum(["facebook","instagram"]);
const syncInput = z.object({ platform, cursor: z.string().max(4000).nullable().optional() });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => !isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s);
const filters = z.object({
  platform: platform.optional(), type: z.string().max(30).optional(), from: day.optional(), to: day.optional(),
  search: z.string().max(200).optional(), sort: z.enum(["newest","views","reach","interactions","watch"]).default("newest"),
  page: z.coerce.number().int().min(1).max(100000).default(1),
});
const audienceInput = z.object({ metric: z.enum(["follower_demographics","reached_audience_demographics","engaged_audience_demographics"]),
  timeframe: z.enum(["this_month","last_30_days"]).default("this_month") });
const sorts = { newest:"published_at DESC NULLS LAST", views:"(metrics->>'views')::numeric DESC NULLS LAST",
 reach:"(metrics->>'reach')::numeric DESC NULLS LAST", interactions:"interaction_count DESC NULLS LAST", watch:"(metrics->>'averageWatchMs')::numeric DESC NULLS LAST" };
const interactions = `COALESCE((metrics->>'interactions')::numeric,
 CASE WHEN metrics->>'comments' IS NOT NULL AND metrics->>'shares' IS NOT NULL
 AND (metrics->>'likes' IS NOT NULL OR metrics->>'reactions' IS NOT NULL)
 THEN COALESCE((metrics->>'likes')::numeric,(metrics->>'reactions')::numeric)
 + (metrics->>'comments')::numeric + (metrics->>'shares')::numeric + COALESCE((metrics->>'saves')::numeric,0) END)`;
const latest = `SELECT i.*, s.metrics, s.captured_at FROM propiq.content_items i
 LEFT JOIN LATERAL (SELECT metrics,captured_at FROM propiq.content_snapshots m
  WHERE m.platform=i.platform AND m.external_id=i.external_id ORDER BY captured_day DESC LIMIT 1) s ON true`;

async function savePost(pool, platform, accountId, item, metrics) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`INSERT INTO propiq.content_items(platform,external_id,account_id,caption,permalink,media_type,published_at)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(platform,external_id) DO UPDATE SET
      caption=EXCLUDED.caption,permalink=EXCLUDED.permalink,media_type=EXCLUDED.media_type,published_at=EXCLUDED.published_at`,
      [platform,item.id,accountId,item.caption,item.permalink,item.type,item.publishedAt]);
    await client.query(`INSERT INTO propiq.content_snapshots(platform,external_id,captured_day,metrics)
      VALUES($1,$2,(now() AT TIME ZONE 'Africa/Nairobi')::date,$3::jsonb)
      ON CONFLICT(platform,external_id,captured_day) DO UPDATE SET metrics=EXCLUDED.metrics,captured_at=now()`,
      [platform,item.id,JSON.stringify(metrics)]);
    await client.query("COMMIT");
  } catch(e) { await client.query("ROLLBACK"); throw e; }
  finally { client.release(); }
}

export function mountContentIntelligence(app, pool, env) {
  const active = new Set();
  async function captureBatch(p, cursor, creds) {
    await pool.query("SELECT 1 FROM propiq.content_items LIMIT 1");
    const account = creds ?? await credentials(p, env);
    const {items,next} = await discover(p,account,cursor);
    let saved = 0;
    for (const post of items) {
      const meta = contentMetadata(p,post);
      const metrics = await postMetrics(p,account.get,post,meta);
      await savePost(pool,p,account.id,meta,metrics);
      saved++;
    }
    return {saved,next};
  }
  // Opt-in. Render free instances sleep; a cron inside an asleep process
  // cannot guarantee a daily capture. Use an always-on host for reliable data.
  if (env.CONTENT_SYNC_ENABLED === "true") {
    cron.schedule("0 7 * * *", async () => {
      for (const p of ["facebook","instagram"]) {
        if (active.has(p)) continue;
        active.add(p);
        try {
          const creds=await credentials(p,env);
          let cursor=null;
          // Daily refresh of the newest 100 posts; manual backfill remains available.
          for(let i=0;i<20;i++){
            const result=await captureBatch(p,cursor,creds);
            if(!result.next||result.next===cursor)break;
            cursor=result.next;
          }
          if(p==="instagram"){
            for(const metric of ["follower_demographics","reached_audience_demographics","engaged_audience_demographics"]){
              await captureAudience(creds,metric,"this_month");
            }
          }
        }catch(e){console.error("Scheduled content sync failed",p,e.code??e.name);}
        finally{active.delete(p);}
      }
    },{timezone:"Africa/Nairobi",noOverlap:true});
  }
  async function captureAudience(creds,metric,timeframe){
    await pool.query("SELECT 1 FROM propiq.content_audience LIMIT 1");
    const out=[];
    for(const breakdown of ["age,gender","country","city"]){
      const result=await audienceBreakdown(creds.get,creds.id,metric,breakdown,timeframe);
      await pool.query(`INSERT INTO propiq.content_audience(platform,account_id,metric,breakdown,timeframe,captured_day,status,results)
        VALUES('instagram',$1,$2,$3,$4,(now() AT TIME ZONE 'Africa/Nairobi')::date,$5,$6::jsonb)
        ON CONFLICT(platform,account_id,metric,breakdown,timeframe,captured_day) DO UPDATE
        SET status=EXCLUDED.status,results=EXCLUDED.results,captured_at=now()`,
        [creds.id,metric,breakdown,timeframe,result.status,JSON.stringify(result.results)]);
      out.push({breakdown,...result});
    }
    return out;
  }
  const error = (res,e) => {
    if (e instanceof z.ZodError) return res.status(400).json({message:"Invalid analytics request."});
    if (e.code === "42P01") return res.status(503).json({message:"Content analytics migration 009 must be applied in Supabase."});
    if (e instanceof GraphError || /^(Meta credentials|Facebook Page token|Invalid or missing Meta|Meta returned)/.test(e.message)) {
      return res.status(502).json({message:e.message});
    }
    // Never expose or log request URLs, credentials, raw upstream errors or SQL values.
    console.error("Content analytics error", e.code ?? e.name);
    return res.status(503).json({message:"Content analytics could not complete. Check the server and database connection."});
  };
  app.post("/api/content/sync", async (req,res) => {
    let lock;
    try {
      const input = syncInput.parse(req.body);
      if (active.has(input.platform)) return res.status(409).json({message:"A sync for this platform is already running."});
      lock = input.platform; active.add(lock);
      res.json(await captureBatch(input.platform,input.cursor));
    } catch(e) { error(res,e); }
    finally { if(lock) active.delete(lock); }
  });

  app.get("/api/content", async (req,res) => {
    try {
      const f=filters.parse(req.query);
      if(f.from && f.to && f.from>f.to) return res.status(400).json({message:"Start date must precede end date."});
      const clauses=[], params=[];
      const add = (clause,value) => {params.push(value);clauses.push(clause.replace("?", "$"+params.length));};
      if(f.platform) add("platform=?",f.platform);
      if(f.type) add("media_type=?",f.type);
      if(f.from) add("published_at >= (?::date::timestamp AT TIME ZONE 'Africa/Nairobi')",f.from);
      if(f.to) add("published_at < ((?::date+1)::timestamp AT TIME ZONE 'Africa/Nairobi')",f.to);
      if(f.search) add("caption ILIKE ?", "%"+f.search+"%");
      const where=clauses.length ? " WHERE "+clauses.join(" AND ") : "";
      const cte=`WITH filtered AS (SELECT *, ${interactions} AS interaction_count FROM (${latest}) q${where})`;
      const [rows,summary,types] = await Promise.all([
        pool.query(`${cte} SELECT * FROM filtered ORDER BY ${sorts[f.sort]},platform,external_id LIMIT 50 OFFSET $${params.length+1}`,[...params,(f.page-1)*50]),
        pool.query(`${cte} SELECT COUNT(*)::int AS posts,COUNT(metrics->>'views')::int AS views_count,
         SUM((metrics->>'views')::numeric) AS views,COUNT(metrics->>'reach')::int AS reach_count,
         SUM((metrics->>'reach')::numeric) AS reach,SUM(interaction_count) AS interactions,
         COUNT(interaction_count)::int AS interactions_count,
         MAX(captured_at) AS last_capture FROM filtered`,params),
        pool.query("SELECT DISTINCT media_type FROM propiq.content_items ORDER BY media_type")
      ]);
      res.json({items:rows.rows,summary:summary.rows[0],types:types.rows.map(r=>r.media_type),page:f.page,pages:Math.ceil(summary.rows[0].posts/50)});
    } catch(e){error(res,e);}
  });

  app.get("/api/content/history/:platform/:id",async(req,res)=>{
    try{
      const p=platform.parse(req.params.platform);
      const id=z.string().regex(/^\d+(?:_\d+)?$/).parse(req.params.id);
      const result=await pool.query("SELECT captured_day,captured_at,metrics FROM propiq.content_snapshots WHERE platform=$1 AND external_id=$2 ORDER BY captured_day DESC LIMIT 365",[p,id]);
      res.json({items:result.rows.reverse()});
    }catch(e){error(res,e);}
  });

  app.post("/api/content/audience",async(req,res)=>{
    try{
      const input=audienceInput.parse(req.body);
      const creds=await credentials("instagram",env);
      res.json({items:await captureAudience(creds,input.metric,input.timeframe)});
    }catch(e){error(res,e);}
  });
  app.get("/api/content/audience",async(req,res)=>{
    try{
      const input=audienceInput.parse(req.query);
      const result=await pool.query(`SELECT DISTINCT ON (account_id,breakdown) account_id,breakdown,status,results,captured_at
        FROM propiq.content_audience WHERE platform='instagram' AND metric=$1 AND timeframe=$2
        ORDER BY account_id,breakdown,captured_day DESC`,[input.metric,input.timeframe]);
      res.json({items:result.rows});
    }catch(e){error(res,e);}
  });
}
