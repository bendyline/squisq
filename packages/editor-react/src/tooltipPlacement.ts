const EDGE_PADDING_PX = 8;

export function clampTooltipLeft(
  anchorX: number,
  tooltipWidth: number,
  viewportWidth: number,
): number {
  const maxLeft = Math.max(EDGE_PADDING_PX, viewportWidth - EDGE_PADDING_PX - tooltipWidth);
  const centeredLeft = anchorX - tooltipWidth / 2;
  return Math.min(maxLeft, Math.max(EDGE_PADDING_PX, centeredLeft));
}
