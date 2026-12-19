// Run from the project root with node tests/dashboard-handlers.cjs.
// Capture database-bound payloads without loading .env or contacting a service.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const writes = [];
const db = {
  from(table) {
    const q = {};
    for (const key of ["select","eq","limit","order","in","maybeSingle","single","throwOnError","range","gte","not"]) q[key] = () => q;
    for (const key of ["insert","upsert","update","delete"]) q[key] = row => {
      writes.push({table,key,row});
      return q;
    };
    q.then = resolve => resolve({data:table==="customers" ? [{phone:"919000000001",name:"Guest"}] :
      table==="riders" ? writes.at(-1).row : table==="outbound_messages" ? [] : null,error:null,count:0});
    return q;
  },
  async rpc(name,args) { writes.push({table:name,row:args}); return {data:1,error:null}; }
};
const ctx = {admin:db,staff:{name:"Test",role:"owner"},branch:{name:"Test"}};
const mocks = {
  "server-only":{}, "@/lib/auth":{}, "@/lib/store":{},
  "@/lib/delivery-settings":{getRules:async()=>({pincodes:[]}),setRules:async()=>{}},
  "./menu":{}
};
function load(name) {
  const result = {};
  const src = fs.readFileSync("lib/dashboard/"+name+".ts","utf8");
  const js = ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function("exports","require",js)(result, key=>{
    if (!(key in mocks)) throw Error("Unexpected import "+key);
    return mocks[key];
  });
  return result;
}
function loadStandalone(path) {
  const result = {};
  const src = fs.readFileSync(path,"utf8");
  const js = ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function("exports","require",js)(result, key=>{throw Error("Unexpected import "+key)});
  return result;
}
const {dietOf,dietForDish}=loadStandalone("lib/ordering.ts");
for (const key of ["access","settings","server"]) mocks["@/lib/dashboard/"+key]=load(key);
mocks["@/lib/dashboard/server"].getSettings=async()=>mocks["@/lib/dashboard/settings"].SETTING_DEFAULTS;
mocks["./server"]=mocks["@/lib/dashboard/server"];
mocks["@/lib/banners"]=load("../banners");
mocks["../media"]=load("media");
mocks["./contacts"]=load("handlers/contacts");
async function act(domain,name,body) {
  writes.length=0;
  const handler=load("handlers/"+domain)[domain+"Handler"];
  return handler.actions[name](ctx,body);
}
(async()=>{
  assert.equal(dietOf("Freshness Unleashed","Orange"),"Veg");
  assert.equal(dietOf("One Scoop Away","Vanilla"),"Veg");
  assert.equal(dietForDish("Freshness Unleashed","Orange",false),"Veg");
  assert.equal(dietForDish("One Scoop Away","Vanilla",false),"Veg");
  assert.equal(dietForDish("Burger Cravings","Chicken Burger",false),"Non-veg");
  await act("riders","handover",{id:"test",amount:"500"});
  assert.equal(writes[0].row.amount_paise,50000);
  assert.deepEqual(await act("riders","toggle",{id:"test",is_active:true}),{active:true});
  await assert.rejects(act("riders","handover",{id:"test",amount:"bad"}));
  await act("stock","saveIngredient",{name:"Test",unit:"kg",qty:"12",lowStock:"2",parLevel:"15",cost:"20"});
  const i=writes[0].row[0];
  assert.deepEqual([i.quantity,i.reorder_level,i.par_level,i.cost_paise],[12,2,15,2000]);
  await act("stock","topUp",{id:5,type:"menu_item"});
  assert.equal(writes[0].row.operation,"top_up_par");
  await act("expenses","add",{amount:"123.75",date:"2026-10-10",category:"Test"});
  assert.equal(writes[0].row.expense_date,"2026-10-10");
  assert.equal(writes[0].row.amount_paise,12375);
  const {menuBanners,liveBanner}=mocks["@/lib/banners"];
  const dishes=[{id:18,name:"OCA Special Burger",available:true}];
  const [burger]=menuBanners([],dishes);
  assert.equal(burger.image_url,"/oca-special-burger-banner.webp");
  await act("settings","banner",{id:burger.id,title:"Burger",isActive:"false"});
  assert.equal(writes[0].key,"upsert");
  const merged=menuBanners([writes[0].row,{id:"custom",is_active:true}],dishes);
  assert.equal(merged.length,2);
  assert.deepEqual(merged.filter(b=>liveBanner(b,"2026-12-19")).map(b=>b.id),["custom"]);
  assert.equal(merged[1].title,"Burger");
  assert.equal(merged[1].image_url,burger.image_url);
  assert.equal(liveBanner({...burger,starts_at:"2027-01-01"},"2026-12-19"),false);
  assert.equal(liveBanner({...burger,unavailable:true},"2026-12-19"),false);
  await act("settings","save",{name:"New",opensAt:"09:00",settings:{restaurant_name:"Old"}});
  const settings=Object.fromEntries(writes[0].row.map(r=>[r.key,r.value]));
  assert.equal(settings.restaurant_name,"New");
  assert.equal(settings.opens_at,"09:00");
  await act("loyalty","saveProgram",{type:"visit",earnRatePerVisit:"7",redemptionValue:"1.25"});
  assert.equal(writes[0].row.earn_rate_per_visit,7);
  assert.equal(writes[0].row.paise_per_point,125);
  await act("loyalty","saveTiers",{tiers:[{name:"Premium",min_lifetime_points:500}]});
  assert.equal(writes[0].row.tiers[0].name,"Premium");
  await act("chat","read",{phone:"919000000001"});
  assert.equal(writes[0].row.unread_count,0);
  await act("blast","send",{templateName:"oca_test",headerType:"image",headerImage:"https://example.org/test.jpg",phones:["9000000001"]});
  const msg=writes.at(-1).row[0];
  assert.equal(msg.template_name,"oca_test");
  assert.equal(msg.payload.headerUrl,"https://example.org/test.jpg");
  console.log("Handler payload checks passed");
})().catch(e=>{console.error(e);process.exitCode=1});
