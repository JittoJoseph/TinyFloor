// Read the translated, indexable lists instead of shipping the questions twice.
export function startPicker(picker: HTMLElement) {
  const groups = new Map<string, string[]>();
  for (const list of document.querySelectorAll<HTMLElement>("[data-questions]")) {
    groups.set(list.dataset.questions!, Array.from(list.querySelectorAll("[data-question]"), (q) => q.textContent!));
  }
  groups.set("", Array.from(groups.values()).flat());

  const choices = picker.querySelectorAll<HTMLButtonElement>("[data-choice]");
  const output = picker.querySelector<HTMLElement>("[aria-live]")!;
  const copy = picker.querySelector<HTMLButtonElement>("[data-copy]")!;
  const idle = copy.querySelector<HTMLElement>("[data-idle]")!;
  const success = copy.querySelector<HTMLElement>("[data-success]")!;
  let selected = "";
  let timeout: number | undefined;

  function showCopied(copied: boolean) {
    window.clearTimeout(timeout);
    idle.hidden = copied;
    success.hidden = !copied;
    if (copied) timeout = window.setTimeout(() => showCopied(false), 1800);
  }

  function draw() {
    const questions = groups.get(selected)?.filter((question) => question !== output.textContent);
    if (questions?.length) output.textContent = questions[Math.floor(Math.random() * questions.length)];
    showCopied(false);
  }

  for (const choice of choices) {
    choice.addEventListener("click", () => {
      selected = choice.dataset.choice!;
      for (const item of choices) item.setAttribute("aria-pressed", String(item === choice));
      draw();
    });
  }
  picker.querySelector("[data-draw]")!.addEventListener("click", draw);
  copy.addEventListener("click", async () => {
    const question = output.textContent!;
    try {
      await navigator.clipboard.writeText(question);
      if (output.textContent === question) showCopied(true);
    } catch {
      if (output.textContent === question) window.getSelection()?.selectAllChildren(output);
    }
  });
}
