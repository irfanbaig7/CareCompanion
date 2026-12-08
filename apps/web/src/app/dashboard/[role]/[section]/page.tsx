import { WorkspacePage } from "../../../../components/workspace/WorkspacePage";

export default async function DashboardSection({ params }: { params: Promise<{ role: string; section: string }> }) {
  const { role, section } = await params;
  return <WorkspacePage role={role} requested={section} />;
}
