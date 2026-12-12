/**
 * Custom widgets pass for the runner: comboboxes (react-select-style
 * role="combobox" / aria-haspopup=listbox) and date inputs. It only picks a
 * widget value when an explicit answer exists; everything else is reported.
 *
 * Runs as one async page script per frame: the page context has timers, so it
 * can wait for a dropdown to open and then click the best matching option.
 */
export interface WidgetsPayload {
  answers: Record<string, string>;
}

/** ISO date for an unambiguous answer, else null (ambiguous dates are never guessed). */
export function toIsoDate(answer: string): string | null {
  const text = (answer || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const match = text.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
  if (!match) return null;
  const first = Number(match[1]);
  const second = Number(match[2]);
  const year = match[3];
  if (first > 12 && second <= 12) return `${year}-${String(second).padStart(2, '0')}-${String(first).padStart(2, '0')}`;
  if (second > 12 && first <= 12) return `${year}-${String(first).padStart(2, '0')}-${String(second).padStart(2, '0')}`;
  return null; // day/month ambiguous: ask for YYYY-MM-DD instead of guessing
}
