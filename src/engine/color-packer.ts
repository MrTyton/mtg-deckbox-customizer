import { normalizeHex } from './lid-imprinter';

export interface PackableBox<T = unknown> {
  id: string;
  label: string;
  owner?: string;
  colors: string[];
  payload: T;
}

export interface ColorRun<T = unknown> {
  /** 1-based print run index */
  runIndex: number;
  /** Deduplicated uppercase #RRGGBB colors required by this run */
  colors: string[];
  items: Array<PackableBox<T>>;
  /** True when this run's unique color count exceeds maxColors (e.g. a single box > maxColors) */
  exceedsLimit: boolean;
}

function dedupeColors(colors: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of colors) {
    const h = normalizeHex(c);
    if (!seen.has(h)) {
      seen.add(h);
      out.push(h);
    }
  }
  return out;
}

/**
 * Pack boxes into AMS print runs of at most `maxColors` unique filaments each
 * using Greedy Best-Fit Decreasing:
 *  - Sort items by unique color count descending (tie-break by owner, then label).
 *  - Place each item in the existing run that keeps union <= maxColors while adding
 *    the fewest new colors (tie-break by fewest resulting colors, then earliest run).
 *  - Open a new run if no existing run can fit the item (setting `exceedsLimit` if
 *    a single box itself uses more than `maxColors`).
 */
export function packColorRuns<T>(
  items: Array<PackableBox<T>>,
  maxColors = 9,
): Array<ColorRun<T>> {
  if (items.length === 0) return [];

  const normalized = items.map((item) => ({
    ...item,
    colors: dedupeColors(item.colors),
  }));

  normalized.sort((a, b) => {
    if (b.colors.length !== a.colors.length) return b.colors.length - a.colors.length;
    const ownerCmp = (a.owner ?? '').localeCompare(b.owner ?? '');
    if (ownerCmp !== 0) return ownerCmp;
    return a.label.localeCompare(b.label);
  });

  interface MutableRun {
    colorSet: Set<string>;
    colors: string[];
    items: Array<PackableBox<T>>;
    exceedsLimit: boolean;
  }

  const runs: MutableRun[] = [];

  for (const item of normalized) {
    let bestRun: MutableRun | null = null;
    let bestAdded = Infinity;
    let bestTotal = Infinity;

    for (const run of runs) {
      if (run.exceedsLimit) continue;
      let added = 0;
      for (const c of item.colors) {
        if (!run.colorSet.has(c)) added++;
      }
      const total = run.colors.length + added;
      if (total > maxColors) continue;
      if (added < bestAdded || (added === bestAdded && total < bestTotal)) {
        bestRun = run;
        bestAdded = added;
        bestTotal = total;
      }
    }

    if (bestRun) {
      for (const c of item.colors) {
        if (!bestRun.colorSet.has(c)) {
          bestRun.colorSet.add(c);
          bestRun.colors.push(c);
        }
      }
      bestRun.items.push(item);
    } else {
      runs.push({
        colorSet: new Set(item.colors),
        colors: [...item.colors],
        items: [item],
        exceedsLimit: item.colors.length > maxColors,
      });
    }
  }

  return runs.map((r, i) => ({
    runIndex: i + 1,
    colors: r.colors,
    items: r.items,
    exceedsLimit: r.exceedsLimit,
  }));
}
