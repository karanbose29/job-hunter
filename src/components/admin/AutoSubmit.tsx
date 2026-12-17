"use client";

/** A select that sends its form as soon as it changes, for /admin's filters. Without JS, Apply still works. */
export function AutoSubmitSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}
