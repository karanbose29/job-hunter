"use client";

import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

type Props = {
  children: React.ReactNode;
  formAction?: (formData: FormData) => void | Promise<void>;
  className?: string;
  name?: string;
  value?: string;
};

/**
 * A submit button that disables itself while its form is sending, so it cannot be clicked twice.
 * Only the button that sent the form says "Working…"; others in the same form just wait.
 */
export function SubmitButton({ children, formAction, className = "btn", name, value }: Props) {
  const { pending } = useFormStatus();
  const ref = useRef<HTMLButtonElement>(null);
  const [sent, setSent] = useState(false);

  // The submit event names the button used, also when Enter sends the form through its first button.
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const onSubmit = (e: SubmitEvent) => setSent(e.submitter === ref.current);
    form.addEventListener("submit", onSubmit, true);
    return () => form.removeEventListener("submit", onSubmit, true);
  }, []);

  return (
    <button ref={ref} formAction={formAction} name={name} value={value} disabled={pending} aria-disabled={pending} className={className}>
      {pending && sent ? "Working…" : children}
    </button>
  );
}
