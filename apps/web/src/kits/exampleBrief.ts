// The plan of each example, in both languages. It is stored with the project that is made from the example,
// so Plan opens on a finished plan whose screens are the frames of the example.
import {
  addAudience,
  addDecision,
  addRequirement,
  addScenario,
  addScreenForRequirement,
  createEmptyBrief,
  type BriefDocument,
  type Document,
} from "@layouthero/core";
import type { Locale } from "../i18n/index.ts";
import type { ExampleId } from "./examples.ts";
import type { StarterKitId } from "./starterKits.ts";

interface ExamplePlan {
  summary: string;
  audience: readonly { name: string; jobs: string }[];
  /** `who` is the place in `audience`. */
  scenarios: readonly { who: number; title: string }[];
  decision: { decision: string; rationale: string };
  /** One for each frame of the first page, in the order of the page. */
  requirements: readonly { title: string; acceptance: string; priority?: "must" | "should" }[];
}

type Pick = (pl: string, en: string) => string;

const PLANS: Record<ExampleId, (t: Pick) => ExamplePlan> = {
  "example-landing": (t) => ({
    summary: t("Strona małej pracowni ceramiki: pokazuje kolekcję i zaprasza na warsztaty.", "A page of a small pottery studio: it shows the collection and invites people to workshops."),
    audience: [
      { name: t("Osoba szukająca prezentu", "Someone looking for a gift"), jobs: t("Chce szybko zobaczyć, co jest i ile kosztuje.", "Wants to see quickly what there is and what it costs.") },
      { name: t("Osoba, która chce spróbować", "Someone who wants to try it"), jobs: t("Chce zapisać się na warsztat.", "Wants to book a workshop.") },
    ],
    scenarios: [
      { who: 0, title: t("Ogląda trzy najchętniej wybierane naczynia i przechodzi do kolekcji", "Looks at the three most loved pieces and goes to the collection") },
      { who: 1, title: t("Zapisuje się na warsztat z pierwszego ekranu", "Books a workshop from the first screen") },
    ],
    decision: { decision: t("Ceny widać od razu przy zdjęciach.", "Prices stand next to the pictures."), rationale: t("Bez ceny trzeba by otwierać każde naczynie osobno.", "Without a price every piece would have to be opened.") },
    requirements: [
      { title: t("Pokazać kolekcję na komputerze", "Show the collection on a computer"), acceptance: t("Pierwszy ekran ma nagłówek i dwa przyciski, a niżej są trzy naczynia z ceną.", "The first screen has a heading and two buttons; three pieces with prices follow.") },
      { title: t("Działać tak samo na telefonie", "Work the same on a phone"), acceptance: t("Wszystko mieści się w szerokości 390 px, a przycisk ma całą szerokość.", "Everything fits a width of 390 px, and the button takes the full width.") },
    ],
  }),
  "example-dashboard": (t) => ({
    summary: t("Panel małego sklepu: sprzedaż i zamówienia z tygodnia na jednym ekranie.", "A dashboard of a small shop: the sales and orders of the week on one screen."),
    audience: [{ name: t("Osoba prowadząca sklep", "The person who runs the shop"), jobs: t("Rano sprawdza, co trzeba wysłać i jak idzie sprzedaż.", "Checks in the morning what to ship and how the sales go.") }],
    scenarios: [{ who: 0, title: t("Otwiera panel i od razu widzi, ile zamówień czeka na wysyłkę", "Opens the dashboard and sees at once how many orders wait to be shipped") }],
    decision: { decision: t("Cztery liczby na górze, wykres i lista niżej.", "Four figures on top, a chart and a list below."), rationale: t("Najpierw odpowiedź, potem szczegóły.", "The answer first, then the details.") },
    requirements: [
      { title: t("Pokazać stan sklepu na jednym ekranie", "Show the state of the shop on one screen"), acceptance: t("Sprzedaż, zamówienia, średni koszyk i liczbę paczek do wysłania widać bez przewijania.", "Sales, orders, the average basket and the number to ship are visible without scrolling.") },
    ],
  }),
  "example-mobile": (t) => ({
    summary: t("Aplikacja na telefon, która prowadzi na jednodniową wędrówkę: od wyboru szlaku do ostatniego kroku.", "A phone app for a day walk: from choosing a trail to the last step."),
    audience: [{ name: t("Osoba na jednodniowej wycieczce", "Someone on a day trip"), jobs: t("Chce wybrać szlak na swoje siły i nie zgubić drogi.", "Wants a trail that fits their strength, and not to get lost.") }],
    scenarios: [
      { who: 0, title: t("Porównuje dwa szlaki i wybiera krótszy", "Compares two trails and takes the shorter one") },
      { who: 0, title: t("W drodze sprawdza, ile zostało do następnego jeziora", "Checks on the way how far the next lake is") },
    ],
    decision: { decision: t("Trzy ekrany, bez zakładania konta.", "Three screens, no account."), rationale: t("Na szlaku liczy się prosta droga i krótki czas.", "On a trail a short and simple way counts.") },
    requirements: [
      { title: t("Wybrać szlak", "Choose a trail"), acceptance: t("Każdy szlak ma zdjęcie, długość i czas przejścia.", "Every trail has a picture, a length and a walking time.") },
      { title: t("Poznać szlak przed wyjściem", "Know the trail before leaving"), acceptance: t("Widać długość, czas, podejście i listę rzeczy do zabrania.", "Length, time, climb and a list of things to take are shown.") },
      { title: t("Wiedzieć, ile zostało", "Know how much is left"), acceptance: t("Odległość do następnego jeziora jest największą liczbą na ekranie.", "The distance to the next lake is the largest figure on the screen.") },
    ],
  }),
  "example-first": (t) => ({
    summary: t("Jeden ekran sklepu z ceramiką, do ćwiczenia pierwszych zmian.", "One screen of a pottery shop, for practising the first changes."),
    audience: [{ name: t("Osoba, która ogląda wazon na telefonie", "Someone looking at a vase on a phone"), jobs: t("Chce wiedzieć, jaki jest duży i ile kosztuje.", "Wants to know how big it is and what it costs.") }],
    scenarios: [{ who: 0, title: t("Czyta opis i dodaje wazon do koszyka", "Reads the description and adds the vase to the cart") }],
    decision: { decision: t("Jeden produkt na ekranie.", "One product on the screen."), rationale: t("Łatwiej skupić się na zdjęciu.", "It is easier to look at the picture.") },
    requirements: [{ title: t("Pokazać jeden produkt", "Show one product"), acceptance: t("Zdjęcie, wysokość, cena i przycisk mieszczą się na jednym ekranie.", "The picture, height, price and button fit one screen.") }],
  }),
};

/** The plan for a project just made from an example; null for a layout that has none. */
export function exampleBrief(id: StarterKitId, title: string, document: Document, locale: Locale): BriefDocument | null {
  if (!(id in PLANS)) return null;
  const t: Pick = (pl, en) => (locale === "pl" ? pl : en);
  const plan = PLANS[id as ExampleId](t);
  let brief: BriefDocument = { ...createEmptyBrief(title), summary: plan.summary };
  for (const person of plan.audience) brief = addAudience(brief, person);
  for (const { who, title: scenario } of plan.scenarios) brief = addScenario(brief, { personaId: brief.audience[who]!.id, title: scenario });
  brief = addDecision(brief, { ...plan.decision, source: "example" });
  const page = document.manifest.pages[0]!;
  plan.requirements.forEach((entry, index) => {
    brief = addRequirement(brief, { priority: "must", ...entry });
    const requirementId = brief.requirements.at(-1)!.id;
    const frameId = page.ordered_root_ids[index]!.value;
    brief = addScreenForRequirement(brief, requirementId, {
      screenName: page.nodes.find((node) => node.id.value === frameId)!.name,
      states: [{ key: "default", name: t("Domyślny", "Default"), critical: true, required: true }],
    });
    brief = { ...brief, screens: brief.screens.map((screen) => (screen.requirementId === requirementId ? { ...screen, frameId } : screen)) };
  });
  return { ...brief, version: 1 };
}
