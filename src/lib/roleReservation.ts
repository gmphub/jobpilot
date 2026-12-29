import { agentHash } from './vacancy';

// An email application can also be advertised through a form on another board.
export async function roleReservationKey(row: { company: string; title: string }) {
  const identity = [row.company, row.title].map(value =>
    value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''));
  return 'mailrole_' + await agentHash(JSON.stringify(identity));
}
