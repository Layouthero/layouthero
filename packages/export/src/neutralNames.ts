// The name of a button or a link of a private layer that has no words of its own. Its layer name would be the
// only other name, and that is private.

/** By the first part of the language tag: button, link. */
const NAMES: Record<string, readonly [string, string]> = {
  en: ["Button", "Link"], pl: ["Przycisk", "Link"], cs: ["Tlačítko", "Odkaz"], de: ["Schaltfläche", "Link"],
  es: ["Botón", "Enlace"], fr: ["Bouton", "Lien"], it: ["Pulsante", "Link"], pt: ["Botão", "Link"], nl: ["Knop", "Link"],
  sk: ["Tlačidlo", "Odkaz"], uk: ["Кнопка", "Посилання"], el: ["Κουμπί", "Σύνδεσμος"], ar: ["زر", "رابط"],
  he: ["כפתור", "קישור"], ja: ["ボタン", "リンク"], ko: ["버튼", "링크"], zh: ["按钮", "链接"],
};

export function neutralName(role: "button" | "link", language: string): string {
  const [button, link] = NAMES[language.split("-")[0]!.toLowerCase()] ?? NAMES.en!;
  return role === "button" ? button : link;
}
