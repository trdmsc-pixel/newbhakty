import test from "node:test";
import assert from "node:assert/strict";
import { funnelSessions, leadSla, leadStatus } from "../src/admin/tabs/growthMetrics";
import { registerLeadRoutes } from "../server/website/lead";

test("funnel de-duplicates measured sessions and needs an observed order", () => {
  const make = (session:string, action_name:string, second:number) => ({ metadata: {session}, action_name, timestamp: new Date(second*1000).toISOString() });
  const rows = [
    make("a","website_view",1), make("a","website_view",2), make("a","website_engaged",3),
    make("a","website_form_start",4),make("a","website_lead",5),
    make("b","website_lead",1),make("b","website_view",2),
    make("c","website_view",1),make("c","website_form_start",2),make("c","website_lead",3),
    make("d","other_event",1),make("d","website_engaged",2),
  ];
  assert.deepEqual(funnelSessions(rows.reverse()).map(s=>s.count),[3,1,1,1]);
});
test("reply SLA does not treat history or malformed timestamps as outstanding", () => {
  const day=Date.parse("2026-12-20T00:00:00Z");
  assert.equal(leadStatus("pending"),"New");
  assert.equal(leadSla("2026-12-19T00:00:00Z","New",day).state,"late");
  assert.equal(leadSla("2026-12-19T00:00:00Z","Replied",day).state,"closed");
  assert.equal(leadSla("bad",undefined,day).state,"unknown");
  assert.equal(leadSla("2026-12-19T23:00:00Z","New",day).label,"Due in 23h");
});
test("admin lead dry run uses auth and request validation, not the real lead route",async()=>{
  const routes=new Map<string,Function>();
  registerLeadRoutes({post:(p:string,fn:Function)=>routes.set(p,fn)} as any);
  const previous=process.env.ADMIN_PASSWORD;
  process.env.ADMIN_PASSWORD="local-test-password";
  try {
    const call=async (body:object,key?:string)=>{
      let status=200,response:unknown,cache:string|undefined;
      await routes.get("/api/admin/lead/test")!({headers:key?{"x-admin-key":key}:{},body},{
        setHeader(_:string,v:string){cache=v;},status(v:number){status=v;return this;},json(v:unknown){response=v;return this;},
      });
      return {status,response,cache};
    };
    const valid={name:"Fixture",email:"fixture@example.invalid",brief:"Test-only"};
    assert.equal((await call(valid)).status,401);
    assert.equal((await call({...valid,email:"invalid"},"local-test-password")).status,400);
    assert.equal((await call({...valid,website:"spam"},"local-test-password")).status,400);
    assert.deepEqual(await call(valid,"local-test-password"),{status:200,response:{ok:true,dryRun:true},cache:"no-store"});
  } finally {
    if(previous===undefined)delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD=previous;
  }
});

import { PLAY_STAGES, breakdown, leadCsv } from "../src/admin/tabs/growthMetrics";
import { videoDetails } from "../src/admin/workCatalogue";
import { pageSeo, socialImage } from "../src/home/pageSeo";
import { HOME_DEFAULTS } from "../src/home/schema";

test("film path does not treat historic engagement as a play or a CTA",()=>{
  const events=["view","engaged","play","play","cta","form_start","lead"].map((stage,n)=>({
    action_name:"website_"+stage,timestamp:new Date(n*1000).toISOString(),metadata:{session:"abc",film:"Test film"}
  }));
  assert.deepEqual(funnelSessions(events,PLAY_STAGES).map(s=>s.count),[1,1,1,1,1]);
  assert.deepEqual(funnelSessions(events.filter(e=>e.action_name!=="website_play"),PLAY_STAGES).map(s=>s.count),[1,0,0,0,0]);
  assert.deepEqual(breakdown(events,"film"),[{label:"Test film",count:1}]);
});
test("CSV escapes quotes, newlines and spreadsheet formulas",()=>{
  const csv=leadCsv([{full_name:'A "Name"',company:"   =1+1",project_brief:"two\nlines"}]);
  assert.ok(csv.includes('"A ""Name"""'));
  assert.ok(csv.includes("'   =1+1"));
  assert.ok(csv.includes('"two\nlines"'));
});
test("file metadata rounds seconds before formatting the duration",()=>{
  assert.deepEqual(videoDetails(1080,1920,59.9),{duration:"1:00",aspect:"9:16"});
  assert.equal(videoDetails(0,0,Infinity),null);
});
test("SEO inventory has one entry per page backed by declared publish keys",()=>{
  const entries=Object.values(pageSeo);
  assert.equal(new Set(entries.map(p=>p.path)).size,10);
  for(const p of entries) for(const k of [p.title,p.description,p.image,p.index].filter(Boolean)) assert.ok(HOME_DEFAULTS[k],k);
  assert.equal(socialImage("javascript:alert(1)"),"https://www.thechantingstudio.in/og.jpg");
});

test("the website icon chosen in Admin replaces the studio mark, and only a safe address is used", async () => {
  const { withIcon, chosenIcon } = await import("../server/website/publicPages");
  const page = "<head><!-- icons -->\n<link rel=\"icon\" href=\"/favicon.svg?v=3\" />\n<!-- /icons --></head>";
  assert.equal(withIcon(page, null), page);
  assert.equal(withIcon(page, { settings: { hp_favicon: "" } }), page);
  const own = withIcon(page, { settings: { hp_favicon: "/api/media/mark.png" } });
  assert.match(own, /rel="icon" href="\/api\/media\/mark\.png"/);
  assert.doesNotMatch(own, /favicon\.svg/);
  for (const bad of ["javascript:alert(1)", "//evil.example/x.png", "/x.png\" onload=\"y", "http://a.example/x.png"]) assert.equal(chosenIcon({ settings: { hp_favicon: bad } }), "");
});
