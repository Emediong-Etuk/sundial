import type { Metadata } from "next";
import { NewApproval } from "@/components/NewApproval";

export const metadata: Metadata = { title: "New approval" };

export default function Page() {
  return (
    <main id="main" className="page pt-8 pb-16">
      <h1 className="mb-9 text-4xl! sm:text-5xl!">New approval</h1>
      <NewApproval />
    </main>
  );
}
