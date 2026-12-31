import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {mountContentIntelligence} from "../services/content-intelligence/index.js";

async function fixture(pool,fn){
 const app=express();
 app.use(express.json());
 // Mirror the auth boundary that mounts the new routes in server/index.js.
 app.use("/api",(req,res,next)=>req.headers.authorization==="Bearer test"?next():res.status(401).json({message:"Sign in"}));
 mountContentIntelligence(app,pool,{});
 const server=app.listen(0,"127.0.0.1");
 await new Promise(resolve=>server.once("listening",resolve));
 try{
  const url="http://127.0.0.1:"+server.address().port;
  const get=(path,auth=true)=>fetch(url+path,{headers:auth?{authorization:"Bearer test"}:{}});
  await fn(get);
 }finally{await new Promise(resolve=>server.close(resolve));}
}
test("unauthenticated request cannot reach the database",async()=>{
 await fixture({query(){throw Error("unexpected query")}},async get=>{
  const r=await get("/api/content",false);assert.equal(r.status,401);
 });
});
test("filters are parameterized; paging and totals are returned",async()=>{
 const calls=[];
 const pool={async query(sql,params){calls.push({sql,params});return sql.includes("COUNT(*)")?{rows:[{posts:51,views:"4",views_count:1}]}:sql.includes("SELECT DISTINCT media_type")?{rows:[{media_type:"REEL"}]}:{rows:[{external_id:"123",metrics:{views:4}}]};}};
 await fixture(pool,async get=>{
  const r=await get("/api/content?search=O%27Brien&platform=instagram&page=2&sort=views");
  assert.equal(r.status,200);const data=await r.json();assert.equal(data.pages,2);
  assert.equal(data.items[0].metrics.views,4);
  assert.ok(calls.every(c=>!c.sql.includes("O'Brien")));
  assert.ok(calls.some(c=>c.params?.includes("%O'Brien%")));
  assert.ok(calls.some(c=>c.params?.includes(50)));
 });
});
test("invalid dates and sort fail without querying",async()=>{
 await fixture({query(){throw Error("unexpected query")}},async get=>{
  assert.equal((await get("/api/content?sort=drop")).status,400);
  assert.equal((await get("/api/content?from=2026-02-30")).status,400);
  assert.equal((await get("/api/content?from=2026-10-01&to=2026-01-01")).status,400);
 });
});
test("missing additive migration has a safe actionable error",async()=>{
 await fixture({async query(){const e=new Error("private internal details");e.code="42P01";throw e;}},async get=>{
  const r=await get("/api/content");assert.equal(r.status,503);assert.match((await r.json()).message,/migration 009/);
 });
});
