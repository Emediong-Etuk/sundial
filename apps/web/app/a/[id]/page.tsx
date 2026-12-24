import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Approval } from "@/components/LazyApproval";

export async function generateMetadata({ params }: PageProps<"/a/[id]">): Promise<Metadata> {
  return { title: `Approval ${(await params).id}` };
}

export default async function Page({ params }: PageProps<"/a/[id]">) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) notFound();
  return (
    <main id="main" className="page pt-6 pb-16">
      <h1 className="mb-6 text-2xl!">Approval {id}</h1>
      <Approval id={id} />
    </main>
  );
}
