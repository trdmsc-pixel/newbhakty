/** Only pan the rail if its selected control is clipped. Do not scroll its page ancestors. */
export function revealWorkspaceChip(rail: HTMLElement, chip: HTMLElement, reduced: boolean) {
  const outer = rail.getBoundingClientRect();
  const inner = chip.getBoundingClientRect();
  const pad = Math.min(12, (outer.width - inner.width) / 2);
  const diff = inner.left < outer.left + pad ? inner.left - outer.left - pad
    : inner.right > outer.right - pad ? inner.right - outer.right + pad : 0;
  if (Math.abs(diff) < 1) return;
  // Rails use no CSS smooth scroll; only explicit scrolling animates.
  if (reduced) rail.scrollTo({ left: rail.scrollLeft + diff, behavior: "auto" });
  else rail.scrollBy({ left: diff, behavior: "smooth" });
}
