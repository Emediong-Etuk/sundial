import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Approval, type Reading } from "@/components/Approval";
import { getGrant } from "@/lib/contract";
import { drawsOn } from "@/lib/history";
import { isLaunched, net } from "@/lib/net";
import { nowSeconds } from "@/lib/when";

export async function generateMetadata({ params }: PageProps<"/a/[id]">): Promise<Metadata> {
  return { title: `Approval ${(await params).id}` };
}

/** Read here so the page arrives complete. If this is slow or fails, the browser reads it instead. */
async function read(id: string): Promise<Reading | null> {
  if (!isLaunched()) return null;
  const work = (async () => {
    const grant = await getGrant(net, BigInt(id));
    return { grant, draws: await drawsOn(net, grant) };
  })().catch(() => null);
  return Promise.race([work, new Promise<null>((r) => setTimeout(r, 3000, null))]);
}

export default async function Page({ params }: PageProps<"/a/[id]">) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) notFound();
  const reading = await read(id);
  return (
    <main id="main" className="page pt-6 pb-16">
      <h1 className="mb-6 text-2xl!">Approval {id}</h1>
      <Approval id={id} reading={reading} at={nowSeconds()} />
    </main>
  );
}
