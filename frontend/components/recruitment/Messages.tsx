"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { input, outline, pill, portal, type Person } from "@/lib/portal";

type Message = { id: number; sender: string; body: string; created: string };
type Conversation = { id: string; name: string; last_message: Message | null };
const endpoint = "/messages/conversations";

function messageTime(value: string) {
  return new Date(value.replace(" ", "T") + "Z").toLocaleString("en-GB", {
    timeZone: "Asia/Kuala_Lumpur", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

function Chat({ conversation, user, onSent }: {
  conversation: Conversation;
  user: Person;
  onSent: (id: string, message: Message) => void;
}) {
  const [messages, setMessages] = useState<Message[]>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const history = useRef<HTMLDivElement>(null);
  const keepAtBottom = useRef(true);
  const newest = messages?.at(-1)?.id;
  const path = endpoint + "/" + encodeURIComponent(conversation.id);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const data = await portal<Message[]>(path);
        if (active) setMessages(current => (current?.at(-1)?.id ?? 0) > (data.at(-1)?.id ?? 0) ? current : data);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Could not load the conversation.");
      }
    }
    void load();
    const timer = window.setInterval(load, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [path]);

  useEffect(() => {
    if (history.current && keepAtBottom.current) history.current.scrollTop = history.current.scrollHeight;
  }, [newest]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const message = await portal<Message>(path, "POST", { text: draft });
      keepAtBottom.current = true;
      setMessages(current => [...(current ?? []).filter(item => item.id !== message.id), message].sort((a, b) => a.id - b.id));
      setDraft("");
      onSent(conversation.id, message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send your message.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div ref={history} role="log" aria-label={`Conversation with ${conversation.name}`}
      onScroll={event => {
        const el = event.currentTarget;
        keepAtBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
      }}
      className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-ink/[0.035] p-4">
      {!messages?.length && <p className="text-sm text-ink/65">{messages ? "No messages yet. Say hello." : "Loading messages…"}</p>}
      {messages?.map(message => {
        const mine = message.sender === user.id;
        return <article key={message.id} className={`w-fit max-w-[85%] rounded-2xl px-3 py-2 text-sm ${mine ? "ml-auto bg-accent/15" : "bg-white"}`}>
          <p className="whitespace-pre-wrap break-words">{message.body}</p>
          <p className="mt-1 text-xs text-ink/65">{mine ? "You" : conversation.name} · {messageTime(message.created)}</p>
        </article>;
      })}
    </div>
    <form className="space-y-2 border-t border-ink/10 p-3" onSubmit={send}>
      {error && <p role="alert" className="text-sm text-rose-900">{error}</p>}
      <div className="flex items-center gap-2">
        <input aria-label="Message" placeholder="Write a message…" className={input} value={draft}
          maxLength={4000} onChange={event => setDraft(event.target.value)} />
        <button className={pill} disabled={busy || !draft.trim()}>Send</button>
      </div>
    </form>
  </>;
}

export default function Messages({ user }: { user: Person }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [conversations, setConversations] = useState<Conversation[]>();
  const [error, setError] = useState("");
  const conversation = conversations?.find(item => item.id === selected);

  useEffect(() => {
    if (!open) return;
    let active = true;
    async function load() {
      try {
        const data = await portal<Conversation[]>(endpoint);
        if (active) {
          setConversations(current => {
            const latest = new Map(current?.map(item => [item.id, item.last_message]));
            return data.map(item => {
              const local = latest.get(item.id);
              return local && local.id > (item.last_message?.id ?? 0) ? { ...item, last_message: local } : item;
            }).sort((a, b) => (b.last_message?.id ?? 0) - (a.last_message?.id ?? 0));
          });
          setError("");
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Could not load conversations.");
      }
    }
    void load();
    const timer = window.setInterval(load, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [open]);

  function close() {
    dialog.current?.close();
    setOpen(false);
    setSelected(undefined);
    trigger.current?.focus();
  }

  return <>
    <button ref={trigger} type="button" className={outline} onClick={() => {
      dialog.current?.showModal();
      setOpen(true);
    }}>Messages</button>
    <dialog ref={dialog} aria-labelledby="messages-title" onCancel={event => { event.preventDefault(); close(); }}
      className="fixed inset-0 m-auto h-[min(78dvh,42rem)] w-[calc(100%-1.5rem)] max-w-4xl overflow-hidden rounded-2xl border border-ink/15 bg-[#f3f8fc] text-ink shadow-2xl backdrop:bg-ink/50">
      <div className="flex h-full flex-col">
        <header className="flex items-center justify-between border-b border-ink/10 px-4 py-3">
          <h2 id="messages-title" className="text-lg font-semibold">Messages</h2>
          <button type="button" onClick={close} className={outline} aria-label="Close messages">Close</button>
        </header>
        <div className="grid min-h-0 flex-1 sm:grid-cols-[minmax(13rem,32%)_1fr]">
          <nav aria-label="Conversations" className={`min-h-0 overflow-y-auto border-r border-ink/10 p-2 ${conversation ? "hidden sm:block" : ""}`}>
            {error && <p role="alert" className="p-3 text-sm text-rose-900">{error}</p>}
            {!conversations?.length && !error && <p className="p-3 text-sm text-ink/70">{conversations ? "Conversations appear after a contact invitation is accepted." : "Loading conversations…"}</p>}
            {conversations?.map(item => <button type="button" key={item.id} onClick={() => setSelected(item.id)}
              aria-current={selected === item.id ? "true" : undefined}
              className={`mb-1 flex w-full items-start gap-2 rounded-xl p-2.5 text-left hover:bg-ink/5 ${selected === item.id ? "bg-accent/10" : ""}`}>
              <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent/15 text-sm text-accent">{Array.from(item.name.trim())[0]?.toUpperCase()}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2"><strong className="truncate text-sm">{item.name}</strong>
                  {item.last_message && <span className="shrink-0 text-[10px] text-ink/65">{messageTime(item.last_message.created)}</span>}</span>
                <span className="block truncate text-xs text-ink/70">{item.last_message ? `${item.last_message.sender === user.id ? "You: " : ""}${item.last_message.body}` : "No messages yet"}</span>
              </span>
            </button>)}
          </nav>
          <section aria-label="Selected conversation" className={`min-h-0 min-w-0 flex-col ${conversation ? "flex" : "hidden sm:flex"}`}>
            {open && conversation ? <>
              <div className="flex items-center gap-3 border-b border-ink/10 px-4 py-3">
                <button type="button" className="text-sm text-accent sm:hidden" onClick={() => setSelected(undefined)}>Back</button>
                <h3 className="truncate font-semibold">{conversation.name}</h3>
              </div>
              <Chat key={conversation.id} conversation={conversation} user={user} onSent={(id, message) => {
                setConversations(current => current?.map(item => item.id === id ? { ...item, last_message: message } : item)
                  .sort((a, b) => (b.last_message?.id ?? 0) - (a.last_message?.id ?? 0)));
              }} />
            </> : <p className="m-auto p-4 text-sm text-ink/65">Select a conversation.</p>}
          </section>
        </div>
      </div>
    </dialog>
  </>;
}
