import type { NextRequest } from "next/server";

import { relayWorkspace } from "../../../../lib/workspace-relay";

export const runtime = "nodejs";

async function handle(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return relayWorkspace("records", request, (await params).path);
}

export { handle as GET, handle as PATCH, handle as POST };
