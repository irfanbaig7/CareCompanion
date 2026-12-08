import Link from "next/link";
import { Suspense } from "react";

import { readHealth } from "../lib/health";

export const dynamic = "force-dynamic";

const healthLabels = {
  ready: "API, database and Redis are ready.",
  waiting: "API is running. Database or Redis setup is pending.",
  unreachable: "The API is unavailable or starting. Refresh to check again.",
  unconfigured: "The hosted API hasn’t been configured yet.",
};

async function ServiceStatus() {
  const health = await readHealth();

  return (
    <p className="flex items-center gap-3 text-sm text-stone-700">
      <span
        aria-hidden="true"
        className={`size-2.5 shrink-0 rounded-full ${health === "ready" ? "bg-teal-600" : "bg-amber-600"}`}
      />
      {healthLabels[health]}
    </p>
  );
}

export default function Home() {
  return (
    <>
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-5 sm:px-10">
          <span className="font-semibold tracking-tight text-teal-900">CareCompanion</span>
          <span className="text-sm text-stone-600">Demo</span>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 pt-20 pb-12 sm:px-10 sm:pt-28">
        <h1 className="max-w-xl text-4xl leading-tight font-semibold tracking-tight sm:text-6xl">
          Hospital care coordination
        </h1>
        <p className="mt-5 max-w-lg text-base leading-relaxed text-stone-700 sm:text-lg">
          This demo uses fictional hospital and patient records.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-4 text-sm font-semibold">
          <Link href="/login" className="rounded-lg bg-teal-800 px-4 py-2.5 text-white hover:bg-teal-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700">Sign in</Link>
          <Link href="/register" className="text-teal-900 underline-offset-4 hover:underline">Create a patient account</Link>
        </div>
        <section
          aria-labelledby="service-status"
          className="mt-10 max-w-lg rounded-2xl border border-stone-200 bg-white p-6"
        >
          <h2 id="service-status" className="mb-3 font-medium">Service status</h2>
          <Suspense fallback={<p className="text-sm text-stone-600">Checking the API…</p>}>
            <ServiceStatus />
          </Suspense>
        </section>
      </main>
    </>
  );
}
