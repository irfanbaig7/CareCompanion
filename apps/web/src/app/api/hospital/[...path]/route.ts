import type { NextRequest } from "next/server";

import { relayWorkspace } from "../../../../lib/workspace-relay";

export const runtime = "nodejs";

async function handle(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return relayWorkspace("hospital", request, (await params).path);
}

export { handle as DELETE, handle as GET, handle as PATCH, handle as POST };
