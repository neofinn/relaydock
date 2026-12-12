export default function Offline() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-8 text-center">
      <h1 className="text-xl font-semibold">You&apos;re offline</h1>
      <p className="mt-2 text-zinc-500">RelayDock needs a connection to reach your models and environments.</p>
    </main>
  );
}
