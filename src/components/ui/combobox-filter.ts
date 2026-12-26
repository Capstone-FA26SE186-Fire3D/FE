import { stripAccents } from "@/utils/strip-accents";
import type { ComboboxGroup } from "./combobox-list";

export function score(value: string, search: string, keywords?: string[]) {
  const needle = stripAccents(search.trim());
  if (!needle) return 1;
  const hay = stripAccents([value, ...(keywords ?? [])].join(" "));
  if (hay.startsWith(needle)) return 1;
  if (hay.includes(needle)) return 0.7;
  const words = needle.split(/\s+/);
  return words.every((word) => hay.includes(word)) ? 0.4 : 0;
}

/** Only mount the first matching rows. cmdk handles ranking and keyboard navigation within them. */
export function limitedGroups(groups: ComboboxGroup[], search: string, maxResults?: number) {
  if (!maxResults) return groups;
  let remaining = maxResults;
  return groups.flatMap(({ name, items }) => {
    const matches = [];
    for (const item of items) {
      if (!remaining) break;
      if (search && !score(item.label, search, item.keywords)) continue;
      matches.push(item);
      remaining--;
    }
    return matches.length ? [{ name, items: matches }] : [];
  });
}
