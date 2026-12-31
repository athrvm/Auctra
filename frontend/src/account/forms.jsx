import { useRef, useState } from "react";
import { Form } from "react-aria-components";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { Textarea } from "@/components/base/textarea/textarea";

export function useAction() {
  const active = useRef(false);
  const [state, setState] = useState({ pending: false, error: "", notice: "" });

  async function run(task) {
    if (active.current) return;
    active.current = true;
    setState({ pending: true, error: "", notice: "" });
    try {
      const notice = await task();
      setState({ pending: false, error: "", notice: typeof notice === "string" ? notice : "" });
    } catch (error) {
      setState({ pending: false, error: error.message, notice: "" });
    } finally {
      active.current = false;
    }
  }

  return { ...state, run };
}

export function ActionFeedback({ action }) {
  return <>
    <p className="account-feedback account-error" role="alert">{action.error}</p>
    <p className="account-feedback account-notice" role="status">{action.notice}</p>
  </>;
}

export function AccountForm({ fields, submit, busyLabel = "Saving…", onSubmit, action: managedAction, children }) {
  const localAction = useAction();
  const action = managedAction ?? localAction;
  function submitForm(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    action.run(() => onSubmit(values));
  }
  return (
    <Form className="account-form" onSubmit={submitForm}>
      {fields.map(({ multiline, optional, ...field }) => {
        const Control = multiline ? Textarea : Input;
        return <Control key={field.name} isRequired={!optional} fieldClassName="account-field" {...field} />;
      })}
      {children}
      <ActionFeedback action={action} />
      <Button type="submit" className="action account-submit" disabled={action.pending}>
        {action.pending ? busyLabel : submit}
      </Button>
    </Form>
  );
}
