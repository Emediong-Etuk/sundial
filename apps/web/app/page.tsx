import Link from "next/link";
import { Replay } from "@/components/Replay";
import { TourButton } from "@/components/Tour";
import { WhatIf } from "@/components/WhatIf";

export default function Home() {
  return (
    <main id="main">
      <div className="page grid items-center gap-x-14 gap-y-10 pt-8 pb-16 lg:grid-cols-[5fr_7fr] lg:pt-12">
        <div>
          <h1>Approvals that end on the date you picked.</h1>
          <p className="mt-5 max-w-[34rem] text-lg text-soft">
            On Stellar, a 30-day approval is really a count of ledgers. When the network speeds up or slows down, your end date moves.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/new" className="btn">Make an approval</Link>
            <Link href="/proof" className="btn btn-line">See the proof</Link>
          </div>
          <TourButton />
        </div>
        <Replay />
      </div>
      <div className="border-y border-line bg-raised">
        <WhatIf />
      </div>
      <section className="page grid gap-x-14 gap-y-6 py-16 md:grid-cols-2" aria-labelledby="how">
        <h2 id="how">Sundial checks the clock on every draw.</h2>
        <div className="max-w-prose space-y-4">
          <p>You choose who can take money, how much, and until when. It stays in your wallet until they take it.</p>
          <p>Each time they do, Sundial compares the network&apos;s own time with your end date. From that second on, every draw is refused, however fast ledgers close.</p>
          <p>Nobody can change the rules, including us. Only the person you chose can take money.</p>
        </div>
      </section>
    </main>
  );
}
