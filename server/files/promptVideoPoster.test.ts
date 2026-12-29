import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { converter } from "./light.js";
import { allowedPromptVideo, hasSavedVideo, makePromptVideoPoster } from "./promptVideoPoster.js";

const url="https://d8j0ntlcm91z4.cloudfront.net/synthetic/practice.mp4";
let dir:string, src:Buffer;
before(async()=>{
  dir=await fsp.mkdtemp(path.join(os.tmpdir(),"poster-fixture-"));
  const tool=await converter();
  assert.ok(tool,"local converter required");
  const p=path.join(dir,"sample.mp4");
  execFileSync(tool!,["-nostdin","-y","-v","error","-f","lavfi","-i","color=c=black:s=640x360:d=1",
    "-f","lavfi","-i","color=c=blue:s=640x360:d=1","-filter_complex","[0:v][1:v]concat=n=2:v=1:a=0",
    "-c:v","libx264","-pix_fmt","yuv420p","-movflags","+faststart",p]);
  src=await fsp.readFile(p);
});
after(async()=>{if(dir)await fsp.rm(dir,{recursive:true,force:true});});

test("external poster sources are exact HTTPS providers and video suffixes only",()=>{
  assert.equal(allowedPromptVideo(url),true);
  for(const x of ["http://d8j0ntlcm91z4.cloudfront.net/a.mp4","https://d8j0ntlcm91z4.cloudfront.net.evil.test/a.mp4",
    "https://127.0.0.1/a.mp4","https://admin@media.fuser.studio/a.mp4","https://media.fuser.studio:8443/a.mp4",
    "https://media.fuser.studio/a.png","https://media.fuser.studio/a.m3u8"])assert.equal(allowedPromptVideo(x),false,x);
});
test("exact saved video URL required under a prompt",()=>{
  assert.equal(hasSavedVideo({references:[{type:"video",url}]},url),true);
  assert.equal(hasSavedVideo({references:[{type:"image",url}]},url),false);
  assert.equal(hasSavedVideo({results:[{kind:"video",url}]},url),true);
  assert.equal(hasSavedVideo({results:[{kind:"image",url}]},url),false);
  assert.equal(hasSavedVideo({results:[{kind:"audio",url}]},url),false);
  assert.equal(hasSavedVideo({results:[{kind:"video",mirror_url:url}]},url),true);
  assert.equal(hasSavedVideo({results:[{kind:"video",url:url+"?a=1"}]},url),false);
});
test("poster is real, skips black leader, bounded WebP and deduplicates fetches",async()=>{
  let count=0;
  const fetcher=async(input:any,init:any)=>{
    assert.equal(input,url);assert.equal(init.redirect,"error");assert.ok(init.signal);
    count++;
    return new Response(new Uint8Array(src),{headers:{"Content-Type":"video/mp4","Content-Length":String(src.length)}});
  };
  const [a,b]=await Promise.all([makePromptVideoPoster(url,fetcher as typeof fetch),makePromptVideoPoster(url,fetcher as typeof fetch)]);
  assert.equal(count,1);assert.deepEqual(a,b);assert.ok(a.length<=400_000);
  const info=await sharp(a).metadata();
  assert.equal(info.width,320);assert.equal(info.height,180);assert.equal(info.format,"webp");
  const pixels=await sharp(a).raw().toBuffer();
  assert.ok(pixels[2]>100,"poster should skip black leader");
  assert.deepEqual(await makePromptVideoPoster(url,fetcher as typeof fetch),a);assert.equal(count,1);
});
test("reject oversized header, non-video, and redirect failures without producing a poster",async()=>{
  await assert.rejects(makePromptVideoPoster(url+"?large=1",(async()=>new Response(new Uint8Array([1]),{headers:{"Content-Type":"video/mp4","Content-Length":String(97*1024*1024)}})) as typeof fetch),/limit/);
  await assert.rejects(makePromptVideoPoster(url+"?bad=1",(async()=>new Response("no",{headers:{"Content-Type":"text/html"}})) as typeof fetch),/Unsupported/);
  await assert.rejects(makePromptVideoPoster(url+"?redirect=1",(async()=>{throw new Error("Redirect refused")}) as typeof fetch),/Redirect/);
});
