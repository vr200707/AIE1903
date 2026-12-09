"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { input, outline, pill, portal, type Person } from "@/lib/portal";

import EvidenceReplyDialog, {type EvidenceState, type Message} from "./EvidenceReplyDialog";
type ContactInvitation = {
  contact_id: string;
  status: "pending" | "accepted" | "declined";
  company: {name: string; description: string; website: string};
  positions: {title: string; description: string}[];
};
type ChatMessage = Message & { written_contact?: string | null; contact_invitation?: ContactInvitation };
type Conversation = { id: string; name: string; last_message: Message | null; unread: number; can_send: boolean };
const endpoint = "/messages/conversations";
const evidenceLabels: Record<EvidenceState, string> = {
  pending: "Awaiting evidence",
  resubmit: "Needs resubmission",
  submitted: "Evidence submitted, Awaiting review",
  verified: "Verified",
  unverifiable: "Unable to verify",
};

function messageTime(value: string) {
  return new Date(value.replace(" ", "T") + "Z").toLocaleString("en-GB", {
    timeZone: "Asia/Kuala_Lumpur", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

function Chat({ conversation, user, onSent, onOpenQuestions, onInvitationResponse }: {
  conversation: Conversation;
  user: Person;
  onSent: (id: string, message: Message) => void;
  onOpenQuestions: () => void;
  onInvitationResponse: (accepted: boolean) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>();
  const [draft, setDraft] = useState("");
  const [evidenceRequest, setEvidenceRequest] = useState<Message>();
  const readThrough=useRef(0);
  const [busy, setBusy] = useState(false);
  const [responding, setResponding] = useState<string>();
  const [error, setError] = useState("");
  const history = useRef<HTMLDivElement>(null);
  const keepAtBottom = useRef(true);
  const newest = messages?.at(-1)?.id;
  const path = endpoint + "/" + encodeURIComponent(conversation.id);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const data = await portal<ChatMessage[]>(path);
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

  useEffect(()=>{
    const el=history.current;
    if(!el||!conversation.unread)return;
    function seen(){
      if(document.hidden||!el||!el.closest("dialog[open]"))return;
      const view=el.getBoundingClientRect();
      const visible=Array.from(el.querySelectorAll<HTMLElement>("[data-incoming]")).filter(node=>{
        const rect=node.getBoundingClientRect();return rect.top<view.bottom&&rect.bottom>view.top;
      });
      const id=Number(visible.at(-1)?.dataset.incoming??0);
      if(id<=readThrough.current)return;
      readThrough.current=id;
      void portal(path+"/read?through="+id,"POST").catch(()=>{readThrough.current=0;});
    }
    const frame=requestAnimationFrame(seen);
    el.addEventListener("scroll",seen);document.addEventListener("visibilitychange",seen);
    return ()=>{cancelAnimationFrame(frame);el.removeEventListener("scroll",seen);document.removeEventListener("visibilitychange",seen);};
  },[path,newest,conversation.unread,messages]);

  function addMessage(message: Message, answered?: {request: Message; state: EvidenceState}) {
    keepAtBottom.current = true;
    setMessages(current => {
      const previous = (current ?? []).filter(item => item.id !== message.id);
      const updated = answered
        ? previous.map(item => item.id === answered.request.id ? {...item, evidence_state: answered.state} : item)
        : previous;
      return [...updated, message].sort((a, b) => a.id - b.id);
    });
    onSent(conversation.id, message);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim() || busy || !conversation.can_send) return;
    setBusy(true);
    setError("");
    try {
      const message = await portal<Message>(path, "POST", { text: draft });
      addMessage(message);
      setDraft("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send your message.");
    } finally {
      setBusy(false);
    }
  }

  async function respond(invitation: ContactInvitation, messageId: number, accept: boolean) {
    if (responding) return;
    setResponding(invitation.contact_id);
    setError("");
    try {
      const result = await portal<{status: ContactInvitation["status"]}>(
        `/contacts/${encodeURIComponent(invitation.contact_id)}/respond?accept=${accept}&message_id=${messageId}`, "POST");
      setMessages(current => current?.map(message => message.id === messageId && message.contact_invitation
        ? {...message, contact_invitation: {...message.contact_invitation, status: result.status}} : message));
      onInvitationResponse(result.status === "accepted");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not respond to the invitation.");
    } finally {
      setResponding(undefined);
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
        const invitation = message.contact_invitation;
        return <article key={message.id} data-incoming={mine?undefined:message.id} className={`w-fit max-w-[85%] rounded-2xl px-3 py-2 text-sm ${mine ? "ml-auto bg-accent/15" : "bg-white"}`}>
          {message.evidence_quote && <blockquote className="mb-2 whitespace-pre-wrap break-words rounded-md bg-ink/[0.04] px-2.5 py-2">
            <p className="mb-1 text-xs font-semibold text-accent">Supporting evidence</p>
            <p>{message.evidence_quote}</p>
          </blockquote>}
          <p className="whitespace-pre-wrap break-words">{message.body}</p>
          {invitation && <section aria-label="Recruitment invitation" className="mt-2 space-y-3 rounded-lg border border-ink/15 bg-white/70 p-3">
            <h4 className="font-semibold">Suggested hiring positions</h4>
            {invitation.positions.map((position, index) => <div key={index} className="space-y-1">
              <h5 className="font-medium">{position.title}</h5>
              <p className="whitespace-pre-wrap break-words text-ink/75">{position.description}</p>
            </div>)}
            <div className="space-y-1 border-t border-ink/10 pt-2">
              <h4 className="font-semibold">{invitation.company.name}</h4>
              <p className="whitespace-pre-wrap break-words text-ink/75">{invitation.company.description}</p>
              {/^https?:\/\//i.test(invitation.company.website) &&
                <a className="link-btn text-accent" href={invitation.company.website} target="_blank" rel="noreferrer">Company website ↗</a>}
            </div>
            {invitation.status === "pending" && !mine && user.role === "candidate"
              ? <div className="flex flex-wrap gap-2">
                  <button type="button" className={pill} disabled={!!responding} onClick={()=>void respond(invitation, message.id, true)}>Accept</button>
                  <button type="button" className={outline} disabled={!!responding} onClick={()=>void respond(invitation, message.id, false)}>Refuse</button>
                </div>
              : <p className="text-xs font-medium text-ink/70" role="status">
                  {invitation.status === "accepted" ? "Invitation accepted" : invitation.status === "declined" ? "Invitation refused" : "Awaiting response"}
                </p>}
          </section>}
          {!mine && user.role === "candidate" && message.written_contact &&
            <Link className={outline+" mt-2 inline-block"} onNavigate={onOpenQuestions}
              href={`/recruitment?contact=${encodeURIComponent(message.written_contact)}#interview`}>Open written questions</Link>}
          {message.evidence_state && <p className="mt-2 text-xs font-medium text-ink/70">{evidenceLabels[message.evidence_state]}</p>}
          {message.evidence_url && /^https?:\/\//i.test(message.evidence_url) &&
            <a className="link-btn mt-2 text-accent" href={message.evidence_url} target="_blank" rel="noreferrer">Open evidence link</a>}
          {message.evidence_image &&
            <a className="link-btn mt-2 text-accent" href={message.evidence_image} target="_blank" rel="noreferrer">View evidence image</a>}
          {user.role === "candidate" && !mine && (message.evidence_state === "pending" || message.evidence_state === "resubmit") &&
            <button type="button" className={outline+" mt-2"} onClick={() => setEvidenceRequest(message)}>Provide evidence</button>}
          <p className="mt-1 text-xs text-ink/65">{mine ? "You" : conversation.name}, {messageTime(message.created)}</p>
        </article>;
      })}
    </div>
    <form className="space-y-2 border-t border-ink/10 p-3" onSubmit={send}>
      {error && <p role="alert" className="text-sm text-rose-900">{error}</p>}
      {conversation.can_send ? <div className="flex items-center gap-2">
        <input aria-label="Message" placeholder="Write a message…" className={input} value={draft}
          maxLength={4000} onChange={event => setDraft(event.target.value)} />
        <button className={pill} disabled={busy || !draft.trim()}>Send</button>
      </div> : <p className="text-sm text-ink/70">An accepted invitation opens the conversation.</p>}
    </form>
    {evidenceRequest && <EvidenceReplyDialog request={evidenceRequest}
      onClose={() => setEvidenceRequest(undefined)}
      onReply={(message, state) => addMessage(message, {request: evidenceRequest, state})}/>}
  </>;
}

export default function Messages({ user, requestedConversation, onClose, onInvitationResponse }: {
  user: Person;
  requestedConversation?: string;
  onClose?: () => void;
  onInvitationResponse?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [manuallyOpen, setManuallyOpen] = useState(false);
  const [selection, setSelection] = useState<string | null>();
  const open = manuallyOpen || !!requestedConversation;
  const selected = selection === undefined ? requestedConversation : selection;
  const [conversations, setConversations] = useState<Conversation[]>();
  const [error, setError] = useState("");
  const conversation = conversations?.find(item => item.id === selected);

  useEffect(() => {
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
  }, []);

  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [open]);

  function dismiss() {
    dialog.current?.close();
    setManuallyOpen(false);
    setSelection(undefined);
  }

  function close() {
    dismiss();
    onClose?.();
    trigger.current?.focus();
  }

  const unread=conversations?.reduce((n,c)=>n+c.unread,0)??0;
  return <>
    <button ref={trigger} type="button" className={outline+" relative"} onClick={() => setManuallyOpen(true)}>Messages
      {unread>0&&<span aria-label={`${unread} unread`} className="absolute -right-2 -top-2 rounded-full bg-rose-700 px-1.5 text-xs font-semibold text-white">{unread}</span>}</button>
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
            {!conversations?.length && !error && <p className="p-3 text-sm text-ink/70">{conversations ? "No invitations or conversations yet." : "Loading conversations…"}</p>}
            {conversations?.map(item => <button type="button" key={item.id} onClick={() => setSelection(item.id)}
              aria-current={selected === item.id ? "true" : undefined}
              className={`mb-1 flex w-full items-start gap-2 rounded-xl p-2.5 text-left hover:bg-ink/5 ${selected === item.id ? "bg-accent/10" : ""}`}>
              <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent/15 text-sm text-accent">{Array.from(item.name.trim())[0]?.toUpperCase()}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2"><strong className="truncate text-sm">{item.name}</strong>
                  {item.unread>0&&<b className="text-xs text-rose-700">{item.unread} new</b>}
                  {item.last_message && <span className="shrink-0 text-xs text-ink/65">{messageTime(item.last_message.created)}</span>}</span>
                <span className="block truncate text-xs text-ink/70">{item.last_message ? `${item.last_message.sender === user.id ? "You: " : ""}${item.last_message.body}` : "No messages yet"}</span>
              </span>
            </button>)}
          </nav>
          <section aria-label="Selected conversation" className={`min-h-0 min-w-0 flex-col ${conversation ? "flex" : "hidden sm:flex"}`}>
            {open && conversation ? <>
              <div className="flex items-center gap-3 border-b border-ink/10 px-4 py-3">
                <button type="button" className="text-sm text-accent sm:hidden" onClick={() => setSelection(null)}>Back</button>
                <h3 className="truncate font-semibold">{conversation.name}</h3>
              </div>
              <Chat key={conversation.id} conversation={conversation} user={user} onOpenQuestions={dismiss} onInvitationResponse={accepted=>{
                if (accepted) setConversations(current => current?.map(item => item.id === conversation.id ? {...item, can_send: true} : item));
                onInvitationResponse?.();
              }} onSent={(id, message) => {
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
