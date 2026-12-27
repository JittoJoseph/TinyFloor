import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";

// Only the localized props for this specific form cross the HTML boundary.
// Use a closed list of imports so Vite splits independent tools by route.
export async function hydrateTool(container: HTMLElement) {
  const props = JSON.parse(container.dataset.toolProps!);
  switch (container.dataset.toolIsland) {
    case "calculator": {
      const { OfficeCostCalculator } = await import("@/components/tools/OfficeCostCalculator");
      hydrateRoot(container, createElement(OfficeCostCalculator, props));
      break;
    }
    case "planner": {
      const { TimeZonePlanner } = await import("@/components/tools/TimeZonePlanner");
      hydrateRoot(container, createElement(TimeZonePlanner, props));
      break;
    }
    case "standup": {
      const { StandupBuilder } = await import("@/components/tools/StandupBuilder");
      hydrateRoot(container, createElement(StandupBuilder, props));
      break;
    }
    case "writer": {
      const { OutOfOfficeWriter } = await import("@/components/tools/OutOfOfficeWriter");
      hydrateRoot(container, createElement(OutOfOfficeWriter, props));
      break;
    }
  }
}
