import { useEffect, useRef } from "react";

const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
let setup;
let deliverCredential;

function googleClient() {
  if (!setup) {
    setup = new Promise((resolve, reject) => {
      const initialize = () => {
        const api = window.google?.accounts?.id;
        if (!api) {
          reject(new Error("Google sign-in is unavailable."));
          return;
        }
        api.initialize({ client_id: clientId, callback: response => deliverCredential?.(response.credential) });
        resolve(api);
      };
      if (window.google?.accounts?.id) {
        initialize();
      } else {
        const script = document.createElement("script");
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        script.onload = initialize;
        script.onerror = () => reject(new Error("Google sign-in is unavailable."));
        document.head.append(script);
      }
    });
  }
  return setup;
}

export default function GoogleSignIn({ complete, action }) {
  const container = useRef(null);
  const latest = useRef({ complete, action });
  useEffect(() => { latest.current = { complete, action }; }, [complete, action]);

  useEffect(() => {
    if (!clientId) return;
    let active = true;
    function receive(credential) {
      latest.current.action.run(() => latest.current.complete({ credential }, "google"));
    }
    deliverCredential = receive;
    googleClient().then(api => {
      if (active) api.renderButton(container.current, {
        theme: "outline", size: "large", text: "signin_with", width: Math.min(360, container.current.clientWidth),
      });
    }).catch(error => {
      if (active) latest.current.action.run(() => { throw error; });
    });
    return () => {
      active = false;
      if (deliverCredential === receive) deliverCredential = undefined;
    };
  }, []);

  return clientId ? <div className="google-signin" ref={container} inert={action.pending || undefined} /> : null;
}
