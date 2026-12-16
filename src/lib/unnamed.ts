/** The company a job saved from a bare link gets until the candidate names it. Kept apart from share.ts so pages in the browser load nothing else. */
export const UNNAMED_COMPANY = "Company not added yet";
export const isUnnamed = (company: string) => company === UNNAMED_COMPANY;
