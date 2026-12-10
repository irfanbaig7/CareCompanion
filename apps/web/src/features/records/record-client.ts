"use client";

import { useEffect, useState } from "react";

import { workspaceRequest, type Workspace } from "../../lib/workspace-client";

export const dateTime = (value: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

export function failureMessage(error: unknown) {
  return error instanceof Error ? error.message : "The operation couldn’t be completed.";
}

type Result<T> = { key: string; data: T; error?: never } | { key: string; error: string; data?: never };

export function useRecord<T>(workspace: Workspace, path: string | undefined, revision: number) {
  const key = `${workspace}:${path}:${revision}`;
  const [result, setResult] = useState<Result<T>>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    workspaceRequest<T>(workspace, path, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setResult({ key, data }); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResult({ key, error: failureMessage(error) });
      });
    return () => controller.abort();
  }, [key, path, workspace]);
  return result?.key === key ? result : undefined;
}
