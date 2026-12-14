/**
 * The choices offered for a candidate's preferences, with the other names each one is known by.
 * Matching (fit/match.ts, fit/places.ts) reads the same lists, so what the page offers and what a
 * job is checked for never drift apart. A choice is stored as its own name, in the same text field
 * a typed answer uses, so nothing here needs a database change. Names must not contain a comma.
 */

export type RoleChoice = {
  name: string;
  /** Other titles for the same job. A posting with one of these in its title is the same role. */
  finds: string[];
  /** Short forms that find the choice when typed, but mean too many things to match a title by. */
  search: string[];
};

// "Name = other title, other title ~ typed short form"
const roles = (list: string): RoleChoice[] => list.trim().split("\n").map((line) => {
  const [names, search = ""] = line.split("~");
  const [name, finds = ""] = names.split("=");
  const items = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
  return { name: name.trim(), finds: items(finds), search: items(search) };
});

export const ROLE_GROUPS: { name: string; roles: RoleChoice[] }[] = [
  { name: "Leadership", roles: roles(`
    Chief executive officer = CEO
    Chief operating officer = COO
    Chief financial officer = CFO
    Chief technology officer = CTO
    Chief marketing officer = CMO
    Chief product officer = CPO
    General manager = GM
    Country manager = Country head
    Business head = Head of business
    Managing director ~ MD
    Chief of staff`) },
  { name: "Strategy and consulting", roles: roles(`
    Strategy manager = Manager of strategy
    Head of strategy = Strategy head, Strategy director, Director of strategy, VP strategy
    AI strategy lead = Head of AI strategy, AI strategy manager, AI strategist
    Business development manager ~ BD manager, BDM
    Management consultant = Strategy consultant
    Corporate development manager`) },
  { name: "Product and projects", roles: roles(`
    Product manager ~ PM
    Senior product manager ~ Senior PM, SPM
    Group product manager ~ GPM
    Director of product = Product director, Director of product management, Director product management
    Head of product = VP product, VP of product
    Program manager = Programme manager
    Project manager
    Business analyst ~ BA`) },
  { name: "Operations and supply chain", roles: roles(`
    Operations manager = Ops manager
    Head of operations = Operations head, VP operations, VP of operations, Director of operations, Operations director
    Supply chain manager
    Procurement manager = Sourcing manager
    Logistics manager
    Plant manager = Plant head`) },
  { name: "Sales and customers", roles: roles(`
    Sales manager
    Head of sales = Sales head, VP sales, VP of sales, Sales director, Director of sales
    Account executive ~ AE
    Account manager
    Key account manager = KAM
    Customer success manager = CSM
    Partnerships manager = Partnership manager, Partner manager`) },
  { name: "Marketing", roles: roles(`
    Marketing manager
    Product marketing manager = PMM
    Growth manager = Growth marketing manager
    Brand manager
    Content lead = Content manager, Head of content
    Head of marketing = Marketing head, VP marketing, VP of marketing, Marketing director, Director of marketing`) },
  { name: "Finance", roles: roles(`
    Finance manager
    Financial analyst = Finance analyst
    FP&A manager
    Chartered accountant ~ CA
    Investment analyst`) },
  { name: "Data and AI", roles: roles(`
    Data analyst
    Data scientist
    Data engineer
    Machine learning engineer = ML engineer
    AI engineer = Artificial intelligence engineer`) },
  { name: "Software", roles: roles(`
    Software engineer = Software developer, Software development engineer, SDE
    Frontend engineer = Front end engineer, Frontend developer, Front end developer
    Backend engineer = Back end engineer, Backend developer, Back end developer
    Full stack engineer = Fullstack engineer, Full stack developer, Fullstack developer
    DevOps engineer = Site reliability engineer, SRE
    QA engineer = Test engineer, Quality assurance engineer
    Engineering manager ~ EM`) },
  { name: "Design", roles: roles(`
    Product designer
    UX designer = User experience designer
    UX researcher = User researcher
    Graphic designer
    Design manager = Head of design`) },
  { name: "People and legal", roles: roles(`
    HR manager = Human resources manager
    HR business partner = HRBP, Human resources business partner, People partner
    Recruiter = Talent acquisition specialist, Talent acquisition partner
    Legal counsel = Corporate counsel
    Compliance manager
    Company secretary`) },
];

/** One place a posting can name. A city on the list covers one or more of these. */
export type Place = { id: string; names: string[]; raw?: RegExp };

export type CityChoice = {
  name: string;
  /** Other names that find it when typed, and that the list shows. */
  also: string[];
  places: Place[];
  /** Its name is also a town elsewhere, so a posting that names another country does not count. */
  common?: boolean;
};

const city = (name: string, also: string[] = [], opts: { places?: Place[]; names?: string[]; raw?: RegExp; common?: boolean } = {}): CityChoice =>
  ({ name, also, common: opts.common, places: opts.places ?? [{ id: name, names: [name, ...also, ...(opts.names ?? [])], raw: opts.raw }] });

export type Country = { name: string; /** With "the" where it needs one. */ inText: string; also: string[]; cities: CityChoice[] };
const country = (name: string, also: string[], cities: CityChoice[], the = false): Country => ({ name, inText: the ? `the ${name}` : name, also, cities });

/** Tier 1 cities only, by choice: the list is short on purpose, and Other takes any city. */
export const INDIA = country("India", ["IND", "Bharat"], [
  city("Delhi NCR", ["Delhi", "New Delhi", "Gurugram", "Gurgaon", "Noida"], { places: [
    { id: "Delhi", names: ["Delhi", "New Delhi", "Delhi NCR", "NCR"] },
    { id: "Gurugram", names: ["Gurugram", "Gurgaon"] },
    { id: "Noida", names: ["Noida", "Greater Noida"] },
    { id: "Faridabad", names: ["Faridabad"] },
    { id: "Ghaziabad", names: ["Ghaziabad"] },
  ] }),
  city("Mumbai", ["Bombay", "Navi Mumbai"], { names: ["Thane"] }),
  city("Bengaluru", ["Bangalore"], { names: ["BLR"] }),
  city("Hyderabad", [], { names: ["Secunderabad"] }),
  city("Chennai", ["Madras"]),
  city("Kolkata", ["Calcutta"]),
  city("Pune", [], { names: ["Poona"] }),
  city("Ahmedabad", [], { names: ["Gandhinagar", "GIFT City"] }),
]);

export const COUNTRIES: Country[] = [
  country("United States", ["US", "USA", "North America", "U S", "U S A", "United States of America"], [
    city("New York", ["NYC", "Manhattan", "Brooklyn"], { names: ["New York City"] }),
    city("New Jersey", ["Jersey City", "Newark", "NJ"], { names: ["Princeton", "Hoboken"] }),
    city("San Francisco", ["Bay Area", "SF"], { names: ["San Francisco Bay Area", "SF Bay Area"] }),
    city("San Jose and Silicon Valley", ["San Jose", "Silicon Valley", "Palo Alto", "Mountain View", "Sunnyvale"], { places: [
      { id: "Silicon Valley", names: ["San Jose", "Silicon Valley", "Palo Alto", "Mountain View", "Sunnyvale", "Santa Clara", "Cupertino", "Menlo Park", "San Mateo", "Redwood City", "Bay Area", "San Francisco Bay Area", "SF Bay Area"] },
    ], common: true }),
    city("Los Angeles", ["LA"], { places: [{ id: "Los Angeles", names: ["Los Angeles", "Santa Monica", "Culver City"], raw: /(^|[;|/(•]\s*|\bRemote - )LA\b(?!\s+[A-Z][a-z])/ }] }),
    city("Seattle", ["Bellevue", "Redmond"], { names: ["Kirkland"], raw: /\bSEA\b/ }),
    city("Austin"),
    city("Dallas", [], { names: ["Plano", "Irving", "Fort Worth"] }),
    city("Houston"),
    city("Chicago", [], { raw: /\bCHI\b/ }),
    city("Boston", ["Cambridge MA"], { names: ["Cambridge Massachusetts"] }),
    city("Washington DC", ["Arlington"], { names: ["Washington D C", "Arlington Virginia", "Arlington VA"] }),
    city("Atlanta", [], { raw: /\bATL\b/ }),
    city("San Diego"),
    city("Denver"),
    city("Miami"),
  ], true),
  country("United Kingdom", ["UK", "GB", "GBR", "Great Britain", "England", "Scotland"], [
    city("London", [], { common: true }), city("Manchester", [], { common: true }), city("Birmingham", [], { common: true }),
    city("Edinburgh"), city("Cambridge", [], { common: true }), city("Bristol", [], { common: true }),
  ], true),
  country("United Arab Emirates", ["UAE", "Emirates"], [city("Dubai"), city("Abu Dhabi"), city("Sharjah")], true),
  country("Australia", ["AUS"], [city("Sydney"), city("Melbourne", [], { common: true }), city("Brisbane"), city("Perth", [], { common: true })]),
  country("Canada", ["CAN"], [city("Toronto"), city("Vancouver", [], { common: true }), city("Montreal"), city("Calgary"), city("Ottawa")]),
  country("Saudi Arabia", ["KSA"], [city("Riyadh"), city("Jeddah")]),
  country("Qatar", [], [city("Doha")]),
  country("Germany", ["Deutschland", "DEU"], [city("Berlin"), city("Munich", [], { names: ["München"] }), city("Frankfurt"), city("Hamburg")]),
  country("Netherlands", ["Holland", "NLD"], [city("Amsterdam"), city("Rotterdam"), city("Eindhoven")], true),
  country("Ireland", ["IRL"], [city("Dublin", [], { common: true })]),
];

/** Both a city and a country, so it is a choice of its own. */
export const SINGAPORE = city("Singapore", [], { names: ["SGP"] });

export const POPULAR_ABROAD = ["Dubai", "Singapore", "London", "New York", "New Jersey", "San Francisco", "Los Angeles", "Sydney", "Melbourne"];

export const REMOTE_CHOICES = [
  { name: "Remote in India", also: ["Work from home", "WFH"], note: "Leaves out remote jobs based abroad" },
  { name: "Remote (worldwide)", also: ["Remote anywhere", "Global"], note: "Includes remote jobs based abroad" },
];

export const anywhereIn = (c: Country) => `Anywhere in ${c.inText}`;

export const WORK_CHOICES = [["any", "Any"], ["onsite", "On site"], ["hybrid", "Hybrid"], ["remote", "Remote"]] as const;
export const NOTICE_CHOICES = ["Immediate", "15 days", "1 month", "2 months", "3 months"];
