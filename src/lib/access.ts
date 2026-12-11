// Only this Google account may open the app. Everything else is refused at the UI,
// and Firestore rules (firestore.rules) enforce the same limit server-side.
export const OWNER_UID = 'xjND75zaEMUIOCMZKmkhV3TrnJL2';

export function isOwner(uid: string | null | undefined): boolean {
  return uid === OWNER_UID;
}
