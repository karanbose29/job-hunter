type Values = {
  title?: string; company?: string; location?: string | null; compensation?: string | null;
  source_url?: string | null; description?: string;
};

/** The job fields shared by "Add a job" and "Edit job". */
export function JobFields({ values = {} }: { values?: Values }) {
  return (
    <>
      <div><label htmlFor="title" className="label">Job title *</label><input id="title" name="title" required maxLength={300} defaultValue={values.title ?? ""} className="input" /></div>
      <div><label htmlFor="company" className="label">Company *</label><input id="company" name="company" required maxLength={300} defaultValue={values.company ?? ""} className="input" /></div>
      <div><label htmlFor="location" className="label">Location</label><input id="location" name="location" defaultValue={values.location ?? ""} className="input" placeholder="For example, Bengaluru (hybrid)" /></div>
      <div><label htmlFor="compensation" className="label">Pay, if stated</label><input id="compensation" name="compensation" defaultValue={values.compensation ?? ""} className="input" placeholder="₹25–30 LPA" /></div>
      <div className="sm:col-span-2">
        <label htmlFor="source_url" className="label">Link to the job or application page</label>
        <input id="source_url" name="source_url" type="url" defaultValue={values.source_url ?? ""} className="input" placeholder="https://" />
        <p className="hint">Saved as a reference only. We do not read the page.</p>
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="description" className="label">Job description</label>
        <textarea id="description" name="description" defaultValue={values.description ?? ""} className="textarea" style={{ minHeight: "14rem" }} placeholder="Paste the full description, including requirements." />
      </div>
    </>
  );
}
