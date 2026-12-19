import { defaultBanner, menuBanners, type Banner } from "@/lib/banners";
import { categoryImages, ownerDb, saveSetting, upload } from "../media";
import { getRules, setRules } from "@/lib/delivery-settings";
import { menu } from "@/lib/store";
import { clearBranchCache, getSettings, HttpError, needRole, str } from "@/lib/dashboard/server";
import { SETTING_KEYS, type SettingKey } from "@/lib/dashboard/settings";
import type { Handler } from "./index";

export const settingsHandler: Handler = {
  sections: ["settings"],
  async get(ctx) {
    const [settings, rules, dishes] = await Promise.all([
      getSettings(ctx),
      getRules(),
      menu(),
    ]);
    const images = await categoryImages(ctx);
    const categories = [...new Set(dishes.map((d) => d.category))].map(
      (name) => ({ id: name, name, image_url: images[name] || null }),
    );
    const pincodes = rules.pincodes.map((pincode) => ({
      pincode,
      area: null,
    }));

    let staff: unknown[] = [];
    let promotions: Banner[] = [];
    if (ctx.admin) {
      const [st, pr] = await Promise.all([
        ctx.admin
          .from("staff")
          .select("id, name, email, role, is_active"),
        ctx.admin.from("promotions").select("*").order("sort_order"),
      ]);
      staff = (st.data ?? []).map((r) => ({
        user_id: r.id,
        name: r.name,
        email: r.email,
        role: r.role,
        branch_id: null,
        is_active: r.is_active ?? true,
      }));
      if (pr.error) throw pr.error;
      promotions = pr.data ?? [];
    }
    return {
      branch: ctx.branch,
      settings,
      me: ctx.staff.userId,
      pincodes,
      staff,
      categories,
      promotions: menuBanners(promotions, dishes),
    };
  },
  actions: {
    async logo(ctx,b) {
      return saveSetting(ctx,"logo_url",await upload(ctx,b.image));
    },
    async categoryImage(ctx,b) {
      const category = str(b.categoryId,80);
      if (!category) throw new HttpError(400,"Select a category");
      return saveSetting(ctx,"category:"+category,await upload(ctx,b.image));
    },
    async banner(ctx,b) {
      const title = str(b.title,120);
      if (!title || (b.startsAt && b.endsAt && b.startsAt>b.endsAt)) throw new HttpError(400,"Check title and dates");
      const payload = {title,description:str(b.description,500),starts_at:b.startsAt||null,ends_at:b.endsAt||null,
        is_active:String(b.isActive)==="true",...(b.image?{image_url:await upload(ctx,b.image)}:{})};
      const db = ownerDb(ctx).from("promotions");
      const write = defaultBanner(b.id) ? db.upsert({id:b.id, ...payload})
        : b.id ? db.update(payload).eq("id",b.id) : db.insert(payload);
      await write.select("id").single().throwOnError();
      return {ok:true};
    },
    async deleteBanner(ctx,b) {
      if (defaultBanner(b.id)) throw new HttpError(400,"Deactivate built-in banners using Edit");
      await ownerDb(ctx).from("promotions").delete().eq("id",b.id).select("id").single().throwOnError();
      return {ok:true};
    },
    async save(ctx, body) {
      needRole(ctx, "owner");
      const updates = {...body.settings} as Record<string,string>;
      for (const [form,key] of Object.entries({name:"restaurant_name",address:"restaurant_address",phone:"restaurant_phone",opensAt:"opens_at",closesAt:"closes_at"})) {
        if (body[form] != null) updates[key] = str(body[form],300);
      }
      if (!ctx.admin) throw new HttpError(400,"Connect Supabase to save restaurant settings");
      if (updates.day_close_time !== undefined) {
        const v = String(updates.day_close_time).trim();
        if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v) || v > "12:00") {
          throw new HttpError(400, "Business day end must be between 00:00 and 12:00, like 03:00");
        }
        updates.day_close_time = v;
      }

      if ([updates.delivery_fee,updates.min_order,updates.free_delivery_above].some(v=>v!=null && (!Number.isFinite(Number(v)) || Number(v)<0)))
        throw new HttpError(400,"Enter valid delivery thresholds");
      const pincodesRaw = (await getRules()).pincodes.join(",");
      const pincodes = Array.from(
        new Set(
          String(pincodesRaw)
            .split(/[,\s]+/)
            .map((s) => s.trim())
            .filter((s) => /^\d{6}$/.test(s)),
        ),
      );
      const allPincodes =
        updates.deliver_all_pincodes !== undefined
          ? String(updates.deliver_all_pincodes) === "true"
          : Boolean((await getRules()).allPincodes);
      const fee = Math.max(0, Math.round(Number(updates.delivery_fee ?? 35)));
      const minimum = Math.max(0, Math.round(Number(updates.min_order ?? 150)));
      const freeEnabled = String(updates.free_delivery_enabled) === "true";
      const freeAt = freeEnabled
        ? Math.max(0, Math.round(Number(updates.free_delivery_above ?? 499)))
        : null;
      await setRules({ pincodes, allPincodes, fee, minimum, freeAt });
      updates.pincodes = pincodes.join(", ");
      clearBranchCache();

      if (ctx.admin) {
        try {
          const rows = Object.entries(updates)
            .filter(([k]) => SETTING_KEYS.includes(k as SettingKey))
            .map(([key, value]) => ({
              key,
              value: str(value, 1000),
              updated_at: new Date().toISOString(),
            }));
          if (rows.length) {
            const { error } = await ctx.admin
              .from("restaurant_settings")
              .upsert(rows, { onConflict: "key" });
            if (error) throw new HttpError(500, error.message);
          }
        } catch (err) {
          throw err;
        }
      }
      return { ok: true };
    },
    async addPincode(ctx, body) {
      needRole(ctx, "owner");
      const pin = str(body.pincode, 10);
      if (!/^\d{6}$/.test(pin)) throw new HttpError(400, "Enter a 6-digit pincode");
      const rules = await getRules();
      const pincodes = Array.from(new Set([...rules.pincodes, pin]));
      await setRules({ ...rules, pincodes });
      clearBranchCache();
      return { ok: true };
    },
    async removePincode(ctx, body) {
      needRole(ctx, "owner");
      const pin = str(body.pincode, 10);
      const rules = await getRules();
      await setRules({ ...rules, pincodes: rules.pincodes.filter((p) => p !== pin) });
      clearBranchCache();
      return { ok: true };
    },
    async shiftReportNow(ctx) {
      const db = ownerDb(ctx);
      const settings = await getSettings(ctx);
      const phones = [...new Set(settings.shift_report_numbers.split(/[,\s]+/).filter(p=>/^(91)?\d{10}$/.test(p)).map(p=>"91"+p.slice(-10)))];
      if (!phones.length) throw new HttpError(400,"Save at least one valid shift report number first");
      const {orders} = await import("@/lib/store");
      const {dayShiftMs} = await import("../settings");
      const offset = 19800000-dayShiftMs(settings.day_close_time);
      const since = new Date(Math.floor((Date.now()+offset)/86400000)*86400000-offset).toISOString();
      const sales = (await orders({since,limit:Infinity})).filter(o=>o.status.toLowerCase()!=="cancelled");
      const body = ctx.branch.name+" | "+sales.length+" orders | INR "+sales.reduce((a,o)=>a+o.total,0).toFixed(2);
      await db.from("outbound_messages").insert(phones.map(phone=>({phone,body,status:"pending",payload:{kind:"shift_report",since}}))).throwOnError();
      return {queued:phones.length};
    },
    async addStaff(ctx, body) {
      needRole(ctx, "owner");
      if (!ctx.admin) {
        throw new HttpError(400, "Staff accounts require Supabase cloud mode");
      }
      const name = str(body.name, 100);
      const email = str(body.email, 200).toLowerCase();
      const password = String(body.password ?? "");
      const role = str(body.role, 20) || "staff";

      if (!name) throw new HttpError(400, "Enter the staff member's name");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new HttpError(400, "Enter a valid email address");
      }
      if (password.length < 8) {
        throw new HttpError(400, "Password must be at least 8 characters");
      }
      if (!["owner", "manager", "staff"].includes(role)) {
        throw new HttpError(400, "Invalid role");
      }

      const { data: existingStaff } = await ctx.admin
        .from("staff")
        .select("id")
        .ilike("email", email)
        .maybeSingle();
      if (existingStaff) {
        throw new HttpError(400, "A staff member with this email already exists");
      }

      let userId = "";
      let createdNew = false;
      const { data: created, error: createErr } =
        await ctx.admin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: { name },
        });

      if (createErr) {
        const msg = createErr.message || "Could not create login";
        if (/already|exists|registered/i.test(msg)) {
          const { data: listed } = await ctx.admin.auth.admin.listUsers({
            page: 1,
            perPage: 1000,
          });
          const match = listed?.users?.find(
            (u) => u.email?.toLowerCase() === email,
          );
          if (!match) throw new HttpError(400, msg);
          const { error: updErr } = await ctx.admin.auth.admin.updateUserById(
            match.id,
            { password, email_confirm: true, user_metadata: { name } },
          );
          if (updErr) throw new HttpError(400, updErr.message);
          userId = match.id;
        } else {
          throw new HttpError(400, msg);
        }
      } else if (created.user) {
        userId = created.user.id;
        createdNew = true;
      }

      if (!userId) {
        throw new HttpError(500, "Could not create staff user");
      }

      const { error: dbErr } = await ctx.admin.from("staff").upsert(
        {
          id: userId,
          name,
          email,
          role,
          is_active: true,
        },
        { onConflict: "id" },
      );
      if (dbErr) {
        if (createdNew) {
          await ctx.admin.auth.admin.deleteUser(userId).catch(() => {});
        }
        throw new HttpError(500, dbErr.message);
      }

      return { ok: true };
    },
    async staffRole(ctx, body) {
      needRole(ctx, "owner");
      if (body.userId===ctx.staff.userId) throw new HttpError(400,"Cannot modify your own access");
      await ownerDb(ctx).from("staff").update({ role: str(body.role, 20) }).eq("id", str(body.userId, 64)).select("id").single().throwOnError();
      return { ok: true };
    },
    async staffActive(ctx, body) {
      needRole(ctx, "owner");
      if (body.userId===ctx.staff.userId) throw new HttpError(400,"Cannot modify your own access");
      await ownerDb(ctx).from("staff").update({ is_active: Boolean(body.active) }).eq("id", str(body.userId, 64)).select("id").single().throwOnError();
      return { ok: true };
    },
    async removeStaff(ctx, body) {
      needRole(ctx, "owner");
      if (body.userId===ctx.staff.userId) throw new HttpError(400,"Cannot modify your own access");
      await ownerDb(ctx).from("staff").delete().eq("id", str(body.userId, 64)).select("id").single().throwOnError();
      return { ok: true };
    },
  },
};
