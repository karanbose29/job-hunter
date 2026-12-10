/** Shows ?ok= / ?err= messages passed back after a form action. */
export function Flash({ ok, err }: { ok?: string | string[]; err?: string | string[] }) {
  const okMsg = Array.isArray(ok) ? ok[0] : ok;
  const errMsg = Array.isArray(err) ? err[0] : err;
  if (!okMsg && !errMsg) return null;
  return (
    <p role={errMsg ? "alert" : "status"} className={`notice ${errMsg ? "notice-err" : "notice-ok"} mb-4`}>
      {errMsg ?? okMsg}
    </p>
  );
}
