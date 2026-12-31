/** Facet-specific instructions share the existing adjudication pass and schema. */
export function relevanceRule(facet: string): string {
  const rules: Record<string, string> = {
    geography:
      "Require places and historical polities as substantive geographical objects or frames, including meaningful regional/comparative coverage. Publication or archival location, affiliation, incidental movement, brief comparisons and later reception alone are insufficient.",
    polity:
      "Require a polity as a substantive historical object or geographical frame. Publication/archival location, travel, brief comparisons and later reception alone are insufficient.",
    chronology:
      "Prioritize actual historical investigation, including substantial secondary coverage. Background, publication dates, cited scholarship and incidental comparisons/reception do not establish temporal scope. Later reception counts only when independently investigated. Preserve verified calendar mapping.",
    period:
      "Identify the historical frame of the author's research. Verified dates and places can nominate broad periods for consideration. Date overlap alone does not support a named regime or political era. Treat the era of a text used as a source or model, and periods mentioned as background, as context unless the publication independently investigates that period. In later historiographical discussion, assign the later period only when reception itself is independently investigated. Distinguish the time of reception from the era of the work being received.",
    subject:
      "Require substantive investigation or analytical engagement, not a narrative detail or contextual background.",
    concept:
      "Require an analytical concept employed or substantially investigated, not an ordinary occurrence of its wording. Semantic evidence can establish a concept without its canonical label.",
    event:
      "Require substantive historical investigation, not an event used only as contextual background.",
    institution:
      "Require an institution investigated as a substantive historical actor or object, not merely mentioned.",
    person:
      "Distinguish historical actors/objects of investigation from historians cited in scholarship. Literature-review citation alone is insufficient; a scholar's biography, intellectual development, reception or contribution may be independently investigated. Preserve named-identity grounding.",
    method:
      "Require demonstrated employment, substantive evaluation, theoretical engagement or independent investigation. Do not infer a school from loosely similar arguments. Clearly established scholarly practice need not name the method verbatim.",
    discipline:
      "Require disciplinary orientation or substantive interdisciplinary engagement. Source provenance, incidental tools, technical limitations and brief field references are insufficient; metadata errors during literary research alone do not establish a metadata discipline.",
    genre:
      "Use creator roles, bibliographic type and representative publication structure. An edited collection's coherent theme does not make it a specialized monograph. Compatible forms with independent warrants remain legitimate. Unresolved publication-form conflicts require explicit uncertainty/review.",
  };
  return (
    rules[facet] ??
    "Require substantive investigation or independently relevant analytical coverage; distinguish source material, contextual background and incidental mentions."
  );
}
