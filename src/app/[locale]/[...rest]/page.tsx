import type { Metadata } from "next";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";

/** Catch-all only triggers notFound — keep metadata static for Cache Components. */
export const metadata: Metadata = {
  robots: {
    index: false,
    follow: true,
  },
};

async function CatchAllBody(): Promise<ReactNode> {
  await connection();
  notFound();
}

export default function CatchAll() {
  return (
    <Suspense fallback={null}>
      <CatchAllBody />
    </Suspense>
  );
}
