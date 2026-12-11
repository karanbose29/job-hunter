"use client";

import { useFormStatus } from "react-dom";

type Props = {
  children: React.ReactNode;
  formAction?: (formData: FormData) => void | Promise<void>;
  className?: string;
  name?: string;
  value?: string;
};

/** A submit button that disables itself while its form is sending, so it cannot be clicked twice. */
export function SubmitButton({ children, formAction, className = "btn", name, value }: Props) {
  const { pending } = useFormStatus();
  return (
    <button formAction={formAction} name={name} value={value} disabled={pending} aria-disabled={pending} className={className}>
      {pending ? "Working…" : children}
    </button>
  );
}
