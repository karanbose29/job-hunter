import { describe, expect, it } from "vitest";
import { matchPosting, parsePay, rolePhrases, titleHasRole } from "@/lib/fit/match";
import { inWantedPlace, wantedPlaces, wantsSomewhere } from "@/lib/fit/places";
import { otherNames } from "@/lib/fit/roles";
import { emptyProfile, preferencesSchema } from "@/lib/profile";
import { anywhereIn, COUNTRIES, INDIA, POPULAR_ABROAD, REMOTE_CHOICES, ROLE_GROUPS, SINGAPORE } from "@/lib/preference-lists";

const role = (wanted: string, title: string) => matchPosting({ title, location: null, workplace: null, compensation: null }, emptyProfile(), preferencesSchema.parse({ desired_roles: wanted })).criteria[0].result;
const place = (wanted: string, job: string) => inWantedPlace(job, wantedPlaces(wanted));

describe("the lists", () => {
  const roles = ROLE_GROUPS.flatMap((g) => g.roles);
  const cities = [INDIA, ...COUNTRIES].flatMap((c) => c.cities);

  it("stores every choice as one entry, with no separator in its name", () => {
    for (const r of roles) expect(rolePhrases(r.name), r.name).toEqual([r.name]);
    for (const c of [...cities, SINGAPORE]) expect(wantedPlaces(c.name).ids.size, c.name).toBe(c.places.length);
    for (const c of [INDIA, ...COUNTRIES]) expect([...wantedPlaces(anywhereIn(c)).countries]).toEqual([c.name]);
    for (const r of REMOTE_CHOICES) { expect(r.name).not.toMatch(/[,;/|]/); expect(wantsSomewhere(wantedPlaces(r.name)), r.name).toBe(false); }
  });

  it("names each choice once and offers only listed cities as popular", () => {
    for (const names of [roles.map((r) => r.name), cities.map((c) => c.name)]) expect(new Set(names).size).toBe(names.length);
    for (const p of POPULAR_ABROAD) expect([...cities, SINGAPORE].some((c) => c.name === p), p).toBe(true);
  });

  it("finds every role by its own name and by each other name", () => {
    for (const r of roles) for (const n of [r.name, ...r.finds]) { expect(role(r.name, n), `${r.name} / ${n}`).toBe("meets"); expect(titleHasRole(n, r.name), n).toBe(true); }
  });
});

describe("roles by meaning", () => {
  it("knows other names for a role", () => {
    expect(role("Chief operating officer", "COO")).toBe("meets");
    expect(role("COO", "Chief Operating Officer, India")).toBe("meets");
    expect(role("Country manager", "Country Head - India")).toBe("meets");
    expect(role("VP Operations", "Vice President, Operations")).toBe("meets");
    expect(role("HR Manager", "Human Resources Manager")).toBe("meets");
    expect(role("Software engineer", "Sr. Staff Software Development Engineer")).toBe("meets");
    expect(titleHasRole("KAM - Senior Manager", "Key account manager")).toBe(true);
  });

  it("counts two-letter words, so HR and AI are not ignored", () => {
    expect(role("HR Manager", "Account Manager")).toBe("misses");
    expect(role("AI Strategy", "Content Strategy Lead")).toBe("partly");
    expect(role("AI Strategy", "Director, AI & Data Strategy")).toBe("meets");
  });

  it("does not take working for a chief officer as being one", () => {
    for (const t of ["Executive Assistant, Office of the COO", "Executive Assistant to the COO", "Chief of Staff to COO", "Senior Manager, COO's Office", "Executive Assistant to Chief Operating Officer"]) expect(role("Chief operating officer", t), t).toBe("misses");
  });

  it("leaves short forms with several meanings out of matching", () => {
    expect(role("Chartered accountant", "Account Executive - Pomona, CA")).toBe("misses");
    expect(role("Managing director", "Account Executive - Bethesda, MD")).toBe("misses");
    expect(otherNames("COO")).toEqual(["Chief operating officer"]);
    expect(otherNames("Beekeeper")).toEqual([]);
  });

  it("keeps a typed role working by its own words", () => {
    expect(role("strategy", "Strategy Intern")).toBe("meets");
    expect(role("Beekeeper", "Senior Beekeeper")).toBe("meets");
  });
});

describe("places", () => {
  it("knows other names, and what Delhi NCR covers", () => {
    for (const [w, j] of [["Bengaluru", "Bangalore, IND"], ["New York", "SF, NYC"], ["Delhi NCR", "Gurugram, Haryana"], ["Delhi NCR", "Noida, Uttar Pradesh"], ["London", "GB-London"], ["Los Angeles", "LA"], ["San Francisco", "Remote - SF Bay Area"], ["Montreal", "Montréal, Canada"]]) expect(place(w, j), `${w} / ${j}`).toBe(true);
    expect(place("Gurugram", "Noida, Uttar Pradesh")).toBe(false);
    expect(place("Delhi", "Delhi-NCR")).toBe(true);
  });

  it("does not match on one shared word", () => {
    for (const [w, j] of [["New Jersey", "New York, NY"], ["New York", "New Delhi, India"], ["New York", "York, PA"], ["San Francisco", "San Mateo, CA"], ["Los Angeles", "New Orleans, LA"], ["Dubai, UAE", "Abu Dhabi, UAE"]]) expect(place(w, j), `${w} / ${j}`).toBe(false);
  });

  it("tells cities with the same name apart by the country stated", () => {
    expect(place("London", "London, Ontario")).toBe(false);
    expect(place("Birmingham", "Birmingham, Alabama")).toBe(false);
    expect(place("Dublin", "US-CA-Dublin")).toBe(false);
    expect(place("Cambridge", "Cambridge, MA")).toBe(false);
    expect(place("Boston", "Cambridge, MA")).toBe(true);
    expect(place("London", "London; Toronto, Ontario, Canada")).toBe(true);
  });

  it("covers a whole country when asked", () => {
    const us = "Anywhere in the United States";
    for (const j of ["Austin, TX", "Ohio", "US-CA-Menlo Park", "San Mateo, CA, United States", "SEA, SF"]) expect(place(us, j), j).toBe(true);
    for (const j of ["London, United Kingdom", "Toronto, CA", "Bengaluru, KA, India", "Tbilisi"]) expect(place(us, j), j).toBe(false);
    for (const j of ["Bengaluru", "Jaipur, Rajasthan", "Mohali, IND", "India"]) expect(place("Anywhere in India", j), j).toBe(true);
    expect(place("Anywhere in India", "Indianapolis, Indiana")).toBe(false);
  });

  it("reads a country or state after a city as saying where the city is", () => {
    expect(place("Bengaluru, Karnataka, India", "Mumbai, India")).toBe(false);
    expect(place("Austin, Texas", "Dallas, Texas")).toBe(false);
    expect(place("India", "Pune")).toBe(true);
    expect(wantsSomewhere(wantedPlaces("Remote (India)"))).toBe(false);
  });

  it("matches a place typed by hand only where the job names it", () => {
    expect(place("Agra", "Agra, Uttar Pradesh")).toBe(true);
    expect(place("Navi Town", "Navi Mumbai")).toBe(false);
  });
});

it("reads other dollar currencies as themselves, never as US dollars", () => {
  expect(parsePay("S$120K - S$150K")?.currency).toBe("SGD");
  expect(parsePay("A$120,000")?.currency).toBe("AUD");
  expect(parsePay("US$120,000")?.currency).toBe("USD");
  expect(parsePay("₹30–35 LPA")).toEqual({ currency: "INR", min: 3_000_000, max: 3_500_000, period: "year" });
  expect(parsePay("AED 180K–240K a year")).toMatchObject({ currency: "AED", min: 180_000, max: 240_000 });
});
