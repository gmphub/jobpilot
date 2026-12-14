// Only these Google accounts may open the app. Everything else is refused at the UI,
// and Firestore rules (firestore.rules) enforce the same limit server-side.
export const OWNER_UIDS = ['xjND75zaEMUIOCMZKmkhV3TrnJL2', 'xjFpVGP3mkQxSLCaDB129iWwUWv1'];

export function isOwner(uid: string | null | undefined): boolean {
  return !!uid && OWNER_UIDS.includes(uid);
}
