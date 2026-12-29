import {test} from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {allowedPromptImage,hasSavedImage,makePromptImagePreview} from "./promptImagePreview.js";
const url="https://d8j0ntlcm91z4.cloudfront.net/synthetic/practice.png";
test("provider image allowlist forbids arbitrary hosts, IPs, userinfo, redirects and videos",()=>{
  assert.equal(allowedPromptImage(url),true);
  for(const x of ["http://d8j0ntlcm91z4.cloudfront.net/a.png","https://d8j0ntlcm91z4.cloudfront.net.evil.test/a.png","https://127.0.0.1/a.png","https://x@d8j0ntlcm91z4.cloudfront.net/a.png","https://d8j0ntlcm91z4.cloudfront.net/a.mp4","https://d8j0ntlcm91z4.cloudfront.net:8443/a.png"])assert.equal(allowedPromptImage(x),false,x);
});
test("only exact saved prompt image link is eligible",()=>{
  assert.equal(hasSavedImage({references:[{type:"image",url}]},url),true);
  assert.equal(hasSavedImage({references:[{type:"video",url}]},url),false);
  assert.equal(hasSavedImage({results:[{url,kind:"image"}]},url),true);
  assert.equal(hasSavedImage({results:[{url,kind:"video"}]},url),false);
  assert.equal(hasSavedImage({references:[{type:"image",url:url+"?different=1"}]},url),false);
});
test("outputs bounded actual WebP and disallows redirects",async()=>{
  const src=await sharp({create:{width:1200,height:800,channels:3,background:"#702040"}}).png().toBuffer();
  const fetcher=async(_input:any,init:any)=>{assert.equal(init.redirect,"error");return new Response(new Uint8Array(src),{headers:{"Content-Type":"image/png","Content-Length":String(src.length)}})};
  const b=await makePromptImagePreview(url,320,fetcher as typeof fetch);const info=await sharp(b).metadata();assert.equal(info.format,"webp");assert.equal(info.width,320);assert.ok(b.length<=400_000);
  await assert.rejects(()=>makePromptImagePreview(url+"?oversize",320,(async()=>new Response(new Uint8Array([1]),{headers:{"Content-Type":"image/png","Content-Length":String(40*1024*1024)}})) as typeof fetch),/too large/);
});
