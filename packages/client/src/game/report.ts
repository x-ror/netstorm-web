/**
 * What the game tells the server of battles of itself (report.ts of @netstorm/net): that the page was
 * opened, what is played and how it ends, and that the game broke. Nothing of it names the player,
 * and a browser that asks not to be followed tells nothing. Without a server, as on GitHub Pages,
 * nothing is told either.
 */
import { MAX_ERROR, type Report } from '@netstorm/net';

/** Widths of the window, in CSS pixels, below which it is a phone's or a tablet's. */
const PHONE = 600;
const TABLET = 1100;
/** Errors told of one page: a game that breaks at every frame says so once or twice. */
const MAX_ERRORS = 3;

type Told = Report extends infer R ? (R extends Report ? Omit<R, 't'> : never) : never;

let address = '';
let errors = 0;

export function screenOf(width: number): 'phone' | 'tablet' | 'desktop' {
  if (width < PHONE) {
    return 'phone';
  }

  return width < TABLET ? 'tablet' : 'desktop';
}

/** What an error says, without the addresses in it: they may hold what the player typed. */
export function errorText(reason: unknown): string {
  const said = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
  return said.replace(/\S+:\/\/\S+/g, '…').slice(0, MAX_ERROR);
}

/** Tell the server; whether it hears is not waited for. */
export function report(told: Told): void {
  try {
    if (address) {
      navigator.sendBeacon(address, JSON.stringify({ t: 'event', ...told }));
    }
  } catch {
    // A game that cannot tell of itself is played all the same.
  }
}

function fail(reason: unknown): void {
  if (errors++ < MAX_ERRORS) {
    report({ kind: 'error', message: errorText(reason) });
  }
}

/** From now on the server at this address is told, and first of this visit. */
export function reportTo(server: string | undefined): void {
  const quiet =
    navigator.doNotTrack === '1'
    || (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true;

  if (!server || quiet || !('sendBeacon' in navigator)) {
    return;
  }

  address = server.replace(/^ws/, 'http');
  const width = window.innerWidth;
  report({
    kind: 'visit',
    screen: screenOf(width),
    touch: navigator.maxTouchPoints > 0,
    language: navigator.language.split('-')[0]!.toLowerCase(),
  });
  window.addEventListener('error', (event) => fail(event.error ?? event.message));
  window.addEventListener('unhandledrejection', (event) => fail(event.reason));
}
