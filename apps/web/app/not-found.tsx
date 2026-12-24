import Link from "next/link";

export default function NotFound() {
  return (
    <main id="main" className="page py-20">
      <h1>There&apos;s nothing at this address.</h1>
      <p className="mt-4 text-lg">If someone sent you an approval link, check that you copied all of it.</p>
      <Link href="/" className="btn mt-7">Go to the start</Link>
    </main>
  );
}
