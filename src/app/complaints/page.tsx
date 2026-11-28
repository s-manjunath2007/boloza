import type { Metadata } from "next";
import { ComplaintList } from "@/components/complaint/ComplaintList";

export const metadata: Metadata = { title: "My complaints" };

export default function ComplaintsPage() {
  return <ComplaintList />;
}
