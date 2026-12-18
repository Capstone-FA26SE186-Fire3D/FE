/** Only the current artifact's explicit GlobalId → glTF mapping authorizes a highlight. */
export function nodeNamesFor(ids: string[], semanticMapping: unknown): Set<string> {
  const names = new Set<string>();
  if (!Array.isArray(semanticMapping)) return names;
  const wanted = new Set(ids);
  for (const entry of semanticMapping) {
    if (entry && typeof entry === "object") {
      const row = entry as Record<string, unknown>;
      if (typeof row.ifcGlobalId === "string" && wanted.has(row.ifcGlobalId) && typeof row.nodeId === "string" && row.nodeId) names.add(row.nodeId);
    }
  }
  return names;
}
