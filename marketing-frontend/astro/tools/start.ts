export {};

// Keep React out of articles, directories, question lists and the rest of the
// marketing site. Only a page with a standalone form imports its renderer.
const form = document.querySelector<HTMLElement>("[data-tool-island]");
if (form) void import("./hydrate").then(({ hydrateTool }) => hydrateTool(form));

const picker = document.querySelector<HTMLElement>("[data-question-picker]");
if (picker) void import("./picker").then(({ startPicker }) => startPicker(picker));

for (const group of document.querySelectorAll<HTMLElement>(".tf-filters")) {
  const choices = group.querySelectorAll<HTMLButtonElement>("button[data-filter]");
  const list = document.getElementById(choices[0]?.getAttribute("aria-controls") ?? "");
  if (!list) continue;
  for (const button of choices) {
    button.addEventListener("click", () => {
      const category = button.dataset.filter;
      for (const choice of choices) choice.setAttribute("aria-pressed", String(choice === button));
      for (const article of list.querySelectorAll<HTMLElement>(":scope > [data-category]")) {
        article.hidden = Boolean(category && article.dataset.category !== category);
      }
    });
  }
}
