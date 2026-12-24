/** Which part of the draft a note from the CV reader is about. Saving that part marks it as checked. */
export type WarningSection = "about" | "skills" | "experience";
export const warningSection = (text: string): WarningSection =>
  /\byears\b|your name/i.test(text) ? "about" : /skill/i.test(text) ? "skills" : "experience";

/** The notes still to check once a part has been saved. */
export const warningsLeft = (warnings: string[], checked: string | null) => warnings.filter((w) => warningSection(w) !== checked);
