import { useLayoutEffect, useRef, useState } from "react";
import { Form } from "react-aria-components";
import { Link } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { ScrollFade, useScrollFade } from "@/components/foundations/scroll-fade/scroll-fade";
import { ActionFeedback, useAction } from "@/account/forms";

const time = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" });

export default function RoomChat({ room, user, host, open }) {
  const send = useAction();
  const moderate = useAction();
  const [draft, setDraft] = useState("");
  const log = useRef(null);
  const pinned = useRef(true);
  const fade = useScrollFade();
  const { messages, lot } = room;
  const ready = room.connection === "joined";

  useLayoutEffect(() => {
    const node = log.current;
    if (pinned.current && node) node.scrollTop = node.scrollHeight;
  }, [messages]);

  function scroll(event) {
    const node = event.currentTarget;
    pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 36;
    fade.onScroll(event);
  }

  function submit(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    send.run(async () => {
      try {
        await room.request("chat:send", { text });
      } catch (error) {
        if (error.uncertain) throw new Error("Check the chat before sending again. The room didn’t confirm your message.");
        throw error;
      }
      setDraft(current => current === draft ? "" : current);
    });
  }

  return (
    <section className="live-chat" aria-labelledby="chat-heading">
      <div className="live-chat-heading">
        <h2 id="chat-heading">Room chat</h2>
        {room.viewers !== null && <span>{room.viewers} in room</span>}
      </div>
      {!user ? (
        <Link className="text-action live-signin" to="/login" state={{ from: "/auctions/" + lot._id }}>Sign in to join the chat</Link>
      ) : (
        <>
          <div className="live-chat-window">
            <div className="live-chat-log" role="log" aria-label="Chat messages" ref={log} onScroll={scroll} tabIndex={0}>
              {messages.length ? <ol>{messages.map(message => (
                <li key={message.id}>
                  <div className="live-chat-meta">
                    <strong>{message.name}</strong>
                    <time dateTime={message.createdAt}>{time.format(new Date(message.createdAt))}</time>
                  </div>
                  <p>{message.text}</p>
                  {host && open && <Button className="action chat-remove" variant="ghost" disabled={!ready || moderate.pending}
                    aria-label={"Remove message from " + message.name}
                    onClick={() => moderate.run(() => room.request("stream:moderate", { messageId: message.id }))}>Remove</Button>}
                </li>
              ))}</ol> : <p>{ready ? "No messages yet." : "Connecting to chat…"}</p>}
            </div>
            <ScrollFade progress={fade.progress} />
          </div>
          {open ? (
            <Form className="account-form live-chat-form" onSubmit={submit}>
              <Input label="Message" name="text" isRequired maxLength={500} placeholder="Ask about the lot"
                value={draft} onChange={setDraft} isDisabled={!ready} fieldClassName="account-field" />
              <Button className="action" type="submit" disabled={!ready || send.pending}>Send</Button>
            </Form>
          ) : <p className="live-note">{lot.status === "SCHEDULED" ? "Chat opens when the auction starts." : "Chat is closed."}</p>}
          <ActionFeedback action={send} />
          <ActionFeedback action={moderate} />
        </>
      )}
    </section>
  );
}
