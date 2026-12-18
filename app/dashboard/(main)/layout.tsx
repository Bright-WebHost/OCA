import { redirect } from "next/navigation";
import { getStaffContext } from "@/lib/auth";
import DashboardShell from "./DashboardShell";
import "../dashboard.css";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const staff = await getStaffContext();
  if (!staff) redirect("/dashboard/login");
  return <DashboardShell staff={staff}>{children}</DashboardShell>;
}
