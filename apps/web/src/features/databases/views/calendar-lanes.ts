export interface CalendarDateEvent {
  id: string;
  start: string;
  end: string;
}

export interface WeekEventSegment {
  id: string;
  startCol: number;
  spanCols: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
  laneIndex: number;
}

/**
 * Computes non-overlapping horizontal lane assignments for multi-day and
 * single-day calendar events overlapping a 7-day week slice.
 */
export function allocateWeekLanes(
  weekDays: readonly string[],
  events: readonly CalendarDateEvent[],
): WeekEventSegment[] {
  if (weekDays.length === 0 || events.length === 0) return [];
  const weekStart = weekDays[0]!;
  const weekEnd = weekDays[weekDays.length - 1]!;

  const overlapping = events
    .filter((ev) => ev.end >= weekStart && ev.start <= weekEnd)
    .map((ev) => {
      const clampedStart = ev.start < weekStart ? weekStart : ev.start;
      const clampedEnd = ev.end > weekEnd ? weekEnd : ev.end;
      const startCol = Math.max(0, weekDays.indexOf(clampedStart));
      const endCol = Math.max(startCol, weekDays.indexOf(clampedEnd));
      return {
        id: ev.id,
        startCol,
        endCol,
        spanCols: endCol - startCol + 1,
        continuesBefore: ev.start < weekStart,
        continuesAfter: ev.end > weekEnd,
      };
    })
    .sort((a, b) => a.startCol - b.startCol || b.spanCols - a.spanCols || a.id.localeCompare(b.id));

  // Track occupied endCol per lane
  const laneEndCols: number[] = [];
  const segments: WeekEventSegment[] = [];

  for (const item of overlapping) {
    let laneIndex = laneEndCols.findIndex((endCol) => endCol < item.startCol);
    if (laneIndex === -1) {
      laneIndex = laneEndCols.length;
      laneEndCols.push(item.endCol);
    } else {
      laneEndCols[laneIndex] = item.endCol;
    }
    segments.push({
      id: item.id,
      startCol: item.startCol,
      spanCols: item.spanCols,
      continuesBefore: item.continuesBefore,
      continuesAfter: item.continuesAfter,
      laneIndex,
    });
  }

  return segments;
}
