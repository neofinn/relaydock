"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Composer, startChat } from "@/components/Composer";
import { MenuButton, NewChatButton } from "@/components/Drawer";

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Up late?" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

/** Home: just chat. Type and send to start a plain chat; projects live in the side menu. */
export default function Home() {
  const router = useRouter();
  const [hello, setHello] = useState("");
  useEffect(() => setHello(greeting()), []);

  return (
    <div className="flex h-dvh flex-col">
      <header className="pt-[env(safe-area-inset-top)]">
        <div className="flex h-12 items-center justify-between px-3">
          <MenuButton />
          <NewChatButton />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4">
        <h1 className="mb-6 text-center font-serif text-[28px] leading-tight text-zinc-100">
          {hello}
          <span className="block text-zinc-400">How can I help?</span>
        </h1>
      </main>
      <div className="mx-auto w-full max-w-2xl px-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
        <Composer
          placeholder="Chat with RelayDock"
          onSend={async (msg, c) => router.push(`/chat/${await startChat(msg, { providerConfigId: c.providerId, model: c.model, effort: c.effort })}`)}
        />
        <p className="mt-2 text-center text-[12px] text-zinc-500">For coding, open a project from the menu and ask there.</p>
      </div>
    </div>
  );
}
