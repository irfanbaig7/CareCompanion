import { WorkspacePage } from "../../../../components/workspace/WorkspacePage";

export default async function DashboardSection({ params, searchParams }: {
  params: Promise<{ role: string; section: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ role, section }, search] = await Promise.all([params, searchParams]);
  return <WorkspacePage role={role} requested={section} search={search} />;
}
