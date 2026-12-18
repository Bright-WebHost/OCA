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
    const categories = [...new Set(dishes.map((d) => d.category))].map(
      (name) => ({ id: name, name, image_url: null }),
    );
    const pincodes = rules.pincodes.map((pincode) => ({
      pincode,
      area: null,
    }));

    let staff: unknown[] = [];
    let promotions: unknown[] = [];
    if (ctx.admin) {
      try {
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
        promotions = pr.data ?? [];
      } catch {
        // ignore
      }
    }
    return {
      branch: ctx.branch,
      settings,
      me: ctx.staff.userId,
      pincodes,
      staff,
      categories,
      promotions,
    };
  },
  actions: {
    async save(ctx, body) {
      needRole(ctx, "owner");
      const updates = (body.settings ?? {}) as Record<string, string>;
      if (updates.day_close_time !== undefined) {
        const v = String(updates.day_close_time).trim();
        if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v) || v > "12:00") {
          throw new HttpError(400, "Business day end must be between 00:00 and 12:00, like 03:00");
        }
        updates.day_close_time = v;
      }

      const pincodesRaw = updates.pincodes ?? (await getSettings(ctx)).pincodes;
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
          if (err instanceof HttpError) throw err;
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
      return { ok: true };
    },
    async removePincode(ctx, body) {
      needRole(ctx, "owner");
      const pin = str(body.pincode, 10);
      const rules = await getRules();
      await setRules({ ...rules, pincodes: rules.pincodes.filter((p) => p !== pin) });
      return { ok: true };
    },
    async shiftReportNow() {
      return { ok: true };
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
      if (ctx.admin) await ctx.admin.from("staff").update({ role: str(body.role, 20) }).eq("id", str(body.userId, 64));
      return { ok: true };
    },
    async staffActive(ctx, body) {
      needRole(ctx, "owner");
      if (ctx.admin) await ctx.admin.from("staff").update({ is_active: Boolean(body.active) }).eq("id", str(body.userId, 64));
      return { ok: true };
    },
    async removeStaff(ctx, body) {
      needRole(ctx, "owner");
      if (ctx.admin) await ctx.admin.from("staff").delete().eq("id", str(body.userId, 64));
      return { ok: true };
    },
  },
};
