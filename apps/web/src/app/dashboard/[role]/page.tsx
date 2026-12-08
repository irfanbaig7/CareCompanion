import { WorkspacePage } from "../../../components/workspace/WorkspacePage";

export default async function RoleDashboard({ params }: { params: Promise<{ role: string }> }) {
  return <WorkspacePage role={(await params).role} requested="overview" />;
}
