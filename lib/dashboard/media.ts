import { clearBranchCache, HttpError, needRole, type Ctx } from "./server";

export function ownerDb(ctx: Ctx) {
  needRole(ctx,"owner");
  if (!ctx.admin) throw new HttpError(400,"Connect Supabase to use this feature");
  return ctx.admin;
}

export async function saveSetting(ctx: Ctx,key: string,value: string) {
  await ownerDb(ctx).from("restaurant_settings").upsert({key,value,updated_at:new Date().toISOString()}).throwOnError();
  clearBranchCache();
  return {ok:true};
}

export async function mediaBucket(ctx: Ctx) {
  const storage = ownerDb(ctx).storage;
  const {error} = await storage.createBucket("menu-images", {public:true});
  if (error && !/already exists|duplicate/i.test(error.message)) throw error;
  return storage.from("menu-images");
}

export async function upload(ctx: Ctx, image: File) {
  if (!image?.size || image.size > 4_000_000 || !/^image\/(jpeg|png|webp)$/.test(image.type))
    throw new HttpError(400,"Choose a JPEG, PNG or WebP up to 4 MB");
  const bucket = await mediaBucket(ctx);
  const path = "branding/"+crypto.randomUUID()+"."+image.type.split("/")[1];
  const {error} = await bucket.upload(path,image,{contentType:image.type});
  if (error) throw error;
  return bucket.getPublicUrl(path).data.publicUrl;
}

export async function categoryImages(ctx: Pick<Ctx,"admin">): Promise<Record<string,string>> {
  if (!ctx.admin) return {};
  const {data,error} = await ctx.admin.from("restaurant_settings").select("key,value").like("key","category:%");
  if (error) throw error;
  return Object.fromEntries(data.map(r=>[r.key.slice(9),r.value]));
}
