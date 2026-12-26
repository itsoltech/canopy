/** Keep subjects and actions. Ask also passes these words to Settings search. */
const filler = new Set(
  [
    "a an and are as at be based can canopy could did do does for from get give got have help how i in into is it me my of on please set should show the these this those to use want what where with would you your",
    "aby bazie by czy chce chcialbym chcialabym co dla gdzie jak jaki jakie jest korzystac mi mnie moj moja moje mojej moich moge mozna mozesz na o podstawie pokaz pomoz prosze sa sie te ten uzyc uzywac w we z za ze",
  ].flatMap((line) => line.split(" ")),
);

const fold = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ł", "l");

// Match inflected words against the same vocabulary as the English task titles.
const aliases = new Map<string, string>();

for (const [term, forms] of Object.entries({
  check: "sprawdz sprawdzic sprawdzaj sprawdzanie zweryfikuj",
  website: "strona strone strony www witryna witryne",
  web: "internetowa internetowej",
  browser: "przegladarka przegladarke przegladarce",
  compare: "porownaj porownac porownanie zestaw",
  two: "dwa dwie",
  offers: "oferta oferty ofert propozycje",
  documents: "dokumenty dokumentow",
  products: "produkty produktow",
  prices: "ceny cen",
  invoices: "faktura fakture faktury faktur",
  unpaid: "nieoplacone niezaplacone zalegle",
  write: "napisz napisac",
  create: "stworz stworzyc",
  prepare: "przygotuj przygotowac",
  email: "maila maile maili emaila emaile emaili",
  inbox: "poczta poczte poczty skrzynka skrzynke skrzynki",
  read: "przeczytaj odczytaj",
  message: "wiadomosc",
  messages: "wiadomosci",
  urgent: "pilne pilnych",
  notes: "notatki notatek",
  meeting: "spotkanie spotkania spotkaniu",
  summarize: "summarise podsumuj podsumowac podsumowanie stresc",
  slack: "slacku slacka",
  happened: "wydarzylo",
  morning: "rano",
  today: "dzis dzisiaj dzisiejsza dzisiejsze dzisiejszy",
  yesterday: "wczoraj wczorajsze",
  report: "raport raportu sprawozdanie",
  last: "ostatni ostatniego zeszly zeszlego",
  week: "tydzien tygodnia tygodniu",
  weekly: "tygodniowy tygodniowe cotygodniowy cotygodniowe",
  daily: "codziennie codzienny codzienne",
  every: "kazdy kazdego kazda",
  monday: "poniedzialek poniedzialki poniedzialku",
  tuesday: "wtorek wtorki wtorku",
  wednesday: "sroda srode srody",
  thursday: "czwartek czwartki czwartku",
  friday: "piatek piatki piatku",
  saturday: "sobota sobote soboty",
  sunday: "niedziela niedziele niedzieli",
  schedule: "zaplanuj zaplanowac harmonogram",
  repeat: "powtorz powtarzaj powtarzac",
  reminder: "przypomnij przypomnienie",
  task: "zadanie zadania zadan",
  files: "pliki plikow",
  organize: "uporzadkuj posortuj",
  explain: "wyjasnij wyjasnic wytlumacz",
  project: "projekt projektu projekcie",
  code: "kod kodu",
  changes: "zmiany zmian",
  tests: "testy testow",
  bug: "blad bledu",
  phone: "telefon telefonu telefonie",
  connect: "podlacz polacz sparuj sparowac",
  computer: "komputer komputera komputerze",
  bot: "bota botem",
  thread: "watek watku",
  settings: "ustawienia ustawien ustawieniach",
  change: "zmien zmienic",
  notifications: "powiadomienia powiadomien",
  theme: "motyw motywu",
  keyboard: "klawiaturowe klawiatury",
  shortcuts: "skroty skrotow",
})) {
  for (const word of forms.split(" ")) aliases.set(word, term);
}

export function asksAboutCapabilities(query: string) {
  return /^(?:what can (?:canopy|you) do(?: for me)?|how can (?:canopy|you) help(?: me)?|co mozesz (?:dla mnie )?zrobic|co potrafisz|co umiesz)[?!.]*$/.test(
    fold(query.trim()),
  );
}

export function intentWords(query: string) {
  const text = fold(query)
    .replace(/['’]s\b/g, "")
    .replace(/\be-mail/g, "email")
    .replace(/\bturn (?:on|off)\b/g, " ");

  const tokens = text.match(/[\p{L}\p{N}]+/gu) ?? [];

  return tokens.filter((word) => !filler.has(word)).map((word) => aliases.get(word) ?? word);
}

const cadence =
  /^(?:every|each|day|week|month|daily|weekly|monthly|(?:mon|tues|wednes|thurs|fri|satur|sun|week)days?)$/;

const mailbox = /^(?:e?mails?|messages?|inbox|gmail|outlook|slack)$/;

export function matchIntent(words: readonly string[], title: string, keywords: string) {
  const visible = [...title.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)];
  const terms = keywords.toLowerCase().split(" ");
  const messages = words.some((word) => mailbox.test(word));
  let score = 0;
  const indices = new Set<number>();

  for (const word of words) {
    // A day attached to messages favors reading the inbox over composing a new email.
    if (messages && (word === "today" || word === "yesterday")) {
      if (terms.includes("inbox")) score += 3;
      continue;
    }

    const hit = visible.find(([token]) => token.startsWith(word));

    if (hit) {
      const start = hit.index;

      // An exact keyword like "PR" beats a title prefix like "Prepare".
      if (hit[0] === word) score += start === 0 ? 8 : 5;
      else score += terms.includes(word) ? 3 : 2;

      for (let i = start; i < start + word.length; i++) indices.add(i);
    } else if (terms.includes(word)) score += 3;
    else if (terms.some((term) => term.startsWith(word))) score += 1;
    else if (words.length > 1 && terms.includes("reminder") && cadence.test(word)) score += 1;
    else return undefined;
  }

  return score ? { score, indices: [...indices] } : undefined;
}
