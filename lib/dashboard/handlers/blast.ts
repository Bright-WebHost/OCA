import { contactsHandler } from "./contacts";
import { mediaBucket, ownerDb, saveSetting, upload } from "../media";
import { getSettings, HttpError, needRole, str } from "@/lib/dashboard/server";
import type { Handler } from "./index";

export const blastHandler: Handler = {
  sections: ["blast"],
  async get(ctx) {
    const settings = await getSettings(ctx);
    let sentThisMonth = 0;
    let eligible = 0;
    if (ctx.admin) {
      try {
        const monthStart = new Date(new Date(Date.now()+19800000).toISOString().slice(0,7)+"-01T00:00:00+05:30");
        const [cnt, cust] = await Promise.all([
          ctx.admin
            .from("outbound_messages")
            .select("id", { count: "exact", head: true })
            .not("template_name","is",null).gte("created_at", monthStart.toISOString()),
          ctx.admin
            .from("customers")
            .select("id", { count: "exact", head: true })
            .eq("opted_out", false),
        ]);
        if (cnt.error || cust.error) throw cnt.error || cust.error;
        sentThisMonth = cnt.count ?? 0;
        eligible = cust.count ?? 0;
      } catch { throw new HttpError(503,"Could not verify promotion quota"); }
    }
    const history = await contactsHandler.get!(ctx,new URLSearchParams("view=promos")) as {campaigns:unknown[];stats:unknown};
    return {
      eligible,
      sentThisMonth,
      cap: Number(settings.blast_monthly_limit || 1000),
      headerImage: settings.blast_header_image || "",
      headerVideo: settings.blast_header_video || "",
      template: settings.blast_template,
      nameParams: JSON.parse(settings.blast_name_params || "{}"),
      campaigns: history.campaigns.slice(0,20),
      campaignStats: history.stats,
    };
  },
  actions: {
    async uploadHeader(ctx,b) {
      const url = await upload(ctx,b.image);
      await saveSetting(ctx,"blast_header_image",url);
      return {url};
    },
    async videoUploadUrl(ctx) {
      const bucket = await mediaBucket(ctx);
      const path = "promotions/"+crypto.randomUUID()+".mp4";
      const {data,error}=await bucket.createSignedUploadUrl(path);
      if (error) throw error;
      return {path,token:data.token,url:bucket.getPublicUrl(path).data.publicUrl};
    },
    async saveVideo(ctx,b) {
      return saveSetting(ctx,"blast_header_video",mediaUrl(b.url));
    },
    async saveHeader(ctx,b) {
      return saveSetting(ctx,"blast_header_image",mediaUrl(b.url));
    },
    async send(ctx,b) {
      const db = ownerDb(ctx);
      const template = str(b.templateName,100);
      const header = mediaUrl(b.headerImage);
      if (!/^[a-z0-9_]+$/.test(template) || !header) throw new HttpError(400,"Choose a template and header");
      const selected = Array.isArray(b.phones) ? new Set(b.phones.map((p:string)=>String(p).slice(-10))) : new Set();
      const audience = new Map<string,string>();
      for(let start=0;;start+=500) {
        let q=db.from("customers").select("phone,name").eq("opted_out",false).order("id");
        if (!selected.size && b.filter==="repeat") q=q.gte("total_orders",2);
        if (!selected.size && b.filter==="active_30") q=q.gte("last_order_at",new Date(Date.now()-30*86400000).toISOString());
        const {data,error}=await q.range(start,start+499);
        if (error) throw error;
        for (const c of data) {
          const digits=String(c.phone).replace(/\D/g,"").slice(-10);
          if (digits.length===10 && (!selected.size || selected.has(digits))) audience.set("91"+digits,c.name||"there");
        }
        if(data.length<500) break;
      }
      if (!audience.size) throw new HttpError(400,"No eligible recipients");
      const stats = await blastHandler.get!(ctx,new URLSearchParams()) as {sentThisMonth:number;cap:number;nameParams:Record<string,boolean>};
      if (stats.cap>0 && stats.sentThisMonth+audience.size>stats.cap) throw new HttpError(400,"Monthly promotion limit exceeded");
      const campaign_id=crypto.randomUUID();
      const rows=Array.from(audience,([phone,name])=>({
        phone,template_name:template,status:"pending",campaign_id,
        body:template,payload:{headerType:b.headerType==="video"?"video":"image",headerUrl:header,
          parameters:b.useName?[name]:[],audience:selected.size?"selected":b.filter,staff:ctx.staff.name}
      }));
      await db.from("restaurant_settings").upsert([{key:"blast_template",value:template},
        {key:"blast_name_params",value:JSON.stringify({...stats.nameParams,[template]:!!b.useName})}]).throwOnError();
      await db.from("outbound_messages").insert(rows).throwOnError();
      return {ok:true,queued:rows.length};
    },
  },
};

function mediaUrl(url:unknown) {
  const value=str(url,1000);
  if (value && !/^https:\/\//i.test(value)) throw new HttpError(400,"Use an HTTPS media URL");
  return value;
}
