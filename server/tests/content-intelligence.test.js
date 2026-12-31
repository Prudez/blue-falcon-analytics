import test from "node:test";
import assert from "node:assert/strict";
import {contentMetadata,numberOrNull,nextCursor,postMetrics,audienceBreakdown,credentials,discover,graph,GraphError} from "../services/content-intelligence/meta.js";
const response=(name,value,period="lifetime")=>({name,period,values:[{value}]});
test("Facebook reel ID is the actual attachment ID; image post stays non-reel",()=>{
  let m=contentMetadata("facebook",{id:"110103353851943_1606607638155305",attachments:{data:[{media_type:"video",target:{id:"1530826132300674",url:"https://www.facebook.com/reel/1530826132300674/"}}]}});
  assert.equal(m.reelId,"1530826132300674");assert.equal(m.type,"REEL");
  assert.equal(contentMetadata("facebook",{id:"1_2",attachments:{data:[{media_type:"photo"}]}}).type,"PHOTO");
});
test("distinct zero and null, exact test screenshot metrics",async()=>{
  const get=async(path,{metric})=>({data:metric.split(",").flatMap(n=>{
    const vals={views:4,reach:2,likes:0,ig_reels_avg_watch_time:8982,ig_reels_video_view_total_time:17965};return n in vals?[response(n,vals[n])]:[];
  })});
  const post={id:"18084868772406848",media_product_type:"REELS"};
  const m=await postMetrics("instagram",get,post,contentMetadata("instagram",post));
  assert.deepEqual([m.views,m.reach,m.likes,m.saves,m.averageWatchMs,m.totalWatchMs],[4,2,0,null,8982,17965]);
  assert.equal(numberOrNull(null),null);
});
test("invalid bundled metric falls back individually",async()=>{
 const get=async(path,{metric})=>{if(metric.includes(",")||metric==="saved")throw new GraphError(100);return {data:[response(metric,3)]}};
 const post={id:"123",media_type:"IMAGE"};
 const m=await postMetrics("instagram",get,post,contentMetadata("instagram",post));
 assert.equal(m.saves,null);assert.equal(m.views,3);assert.equal(m.reach,3);
});
test("lifetime Facebook and reel metrics remain separate",async()=>{
 const get=async(path,{metric})=>({data:metric.split(",").flatMap(n=>({
 post_media_view:[response(n,220)],post_total_media_view_unique:[response(n,198)],
 post_video_view_time:[response(n,706594),response(n,60,"day")],fb_reels_total_plays:[response(n,220)],post_video_avg_time_watched:[response(n,3532)]
 }[n]??[]))});
 const item={id:"1_2",attachments:{data:[{target:{url:"https://facebook.com/reel/3/",id:"3"},media_type:"video"}]}};
 const m=await postMetrics("facebook",get,item,contentMetadata("facebook",item));assert.equal(m.views,220);assert.equal(m.reach,198);assert.equal(m.totalWatchMs,706594);assert.equal(m.averageWatchMs,3532);
});
test("audience threshold is unavailable not zero; breakdown keys are preserved",async()=>{
 const threshold=await audienceBreakdown(async()=>{throw new GraphError(3006)}, "123","reached_audience_demographics","age,gender","this_month");
 assert.deepEqual(threshold,{status:"insufficient_audience",results:[]});
 const actual=await audienceBreakdown(async()=>({data:[{total_value:{breakdowns:[{dimension_keys:["age","gender"],results:[{dimension_values:["25-34","F"],value:37}]}]}}]}),"123","follower_demographics","age,gender","this_month");
 assert.deepEqual(actual.results,[{dimensions:{age:"25-34",gender:"F"},count:37}]);
});
test("page token direct selection and cursor-only paging",async()=>{
 const makeGraph=token=>async(path,params)=> token==="user"?{id:"123",access_token:"page-secret"}:{data:[{id:"123_1"}],paging:{next:"https://example.com?access_token=secret",cursors:{after:"cursor"}}};
 const c=await credentials("facebook",{FB_PAGE_ID:"123",FB_ACCESS_TOKEN:"user"},makeGraph);
 const result=await discover("facebook",c,null);assert.equal(result.next,"cursor");assert.equal(JSON.stringify(result).includes("secret"),false);
 assert.equal(nextCursor({}),null);assert.throws(()=>nextCursor({paging:{next:"https://x"}}));
});
test("credentials transmitted only via authorization and invalid token fails explicitly",async()=>{
 const get=graph("secret",false,async(url,options)=>{assert.equal(url.hostname,"graph.facebook.com");assert.equal(url.href.includes("secret"),false);assert.equal(options.headers.Authorization,"Bearer secret");return{ok:false,status:400,json:async()=>({error:{code:190,message:"secret"}})}});
 await assert.rejects(get("123",{metric:"views"}),e=>e.code===190&&!e.message.includes("secret"));
});
