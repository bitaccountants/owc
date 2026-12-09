type PropertyParts = { property_number?: string | null; block?: string | null; society?: string | null };

/** A stored value that names something, as opposed to a blank or a placeholder such as "------" or "NIL". */
const named = (value?: string | null) => {
  const text = (value ?? "").trim();
  return /[\p{L}\p{N}]/u.test(text) && !/^(nil|n\/a|none|null)$/i.test(text);
};

/**
 * Link to the page of the property an application belongs to. Old records often carry
 * only a society with dashes for the plot; those do not identify one property, so they get no link.
 */
export function propertyHref({ property_number, block, society }: PropertyParts): string | null {
  if (!named(property_number) || !named(society)) return null;
  const query = new URLSearchParams({ society: society!.trim(), number: property_number!.trim() });
  if ((block ?? "").trim()) query.set("block", block!.trim());
  return `/properties?${query.toString()}`;
}

/** "Plot 199, Block B-I, M.A JOHAR TOWN" */
export function propertyTitle({ property_number, block, society }: PropertyParts): string {
  return [
    named(property_number) ? `Plot ${property_number!.trim()}` : null,
    named(block) ? `Block ${block!.trim()}` : null,
    (society ?? "").trim() || null,
  ]
    .filter(Boolean)
    .join(", ");
}
