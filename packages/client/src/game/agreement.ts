/** The player's agreement to the rules and the privacy page (policy/), asked for before the network
 * game and the accounts. Remembered per browser. */

/** The day the rules in force are of. A later day asks everybody again. */
export const POLICY_DATE = '2027-01-01';

const STORAGE_KEY = 'netstorm.agreed';

export function hasAgreed(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === POLICY_DATE;
  } catch {
    // Without storage he is asked at each visit.
    return false;
  }
}

export function agree(): void {
  try {
    localStorage.setItem(STORAGE_KEY, POLICY_DATE);
  } catch {
    // Not remembering it only asks him again.
  }
}
