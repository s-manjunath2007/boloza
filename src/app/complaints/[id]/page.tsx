import type { Metadata } from "next";
import { Suspense } from "react";
import { ComplaintDetail } from "@/components/complaint/ComplaintDetail";

export const metadata: Metadata = { title: "Complaint" };

export default async function ComplaintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense>
      <ComplaintDetail id={id} />
    </Suspense>
  );
}
