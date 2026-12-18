import { redirect } from "next/navigation";
import { getStaffContext } from "@/lib/auth";
import { canSee, SECTIONS } from "@/lib/dashboard/access";

export const dynamic = "force-dynamic";

export default async function DashboardIndex() {
  const staff = await getStaffContext();
  if (!staff) redirect("/dashboard/login");
  const first =
    SECTIONS.find((s) => canSee(staff.role, s.key))?.key ?? "orders";
  redirect(`/dashboard/${first}`);
}
