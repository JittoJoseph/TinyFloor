// Fictional demo workspace. Desk labels and app previews use the same roster.
export const team = {
  MS: ["Michael Scott", "#0090ff", "available"],
  PB: ["Pam Beesly", "#ab4aba", "available"],
  OH: ["Oscar Martinez", "#6e56cf", "available"],
  KM: ["Kevin Malone", "#e5484d", null],
  DS: ["Dwight Schrute", "#f76b15", "busy"],
  AM: ["Angela Martin", "#d6409f", "available"],
  JH: ["Jim Halpert", "#3e63dd", "available"],
} as const;

export type Person = keyof typeof team;
