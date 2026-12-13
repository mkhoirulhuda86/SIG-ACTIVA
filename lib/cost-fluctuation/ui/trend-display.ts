import type { TrendNote } from './trend';
import { moneyCents } from './workspace';

type Suggestion = NonNullable<TrendNote['suggestion']>;
type TrendDriver = Suggestion['primary'][number];

/** Headings describe the sign of individual GL changes, not the direction of the net change. */
export function trendDriversByDirection(suggestion: Suggestion) {
  const increases: TrendDriver[] = [];
  const decreases: TrendDriver[] = [];
  for (const entry of [...suggestion.primary, ...suggestion.offsets]) {
    const amount = moneyCents(entry.amount);
    if (amount > BigInt(0)) increases.push(entry);
    if (amount < BigInt(0)) decreases.push(entry);
  }
  return { increases, decreases };
}
