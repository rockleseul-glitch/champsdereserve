import { hacher, verifier } from '../src/auth.js';
import { peut } from '../src/permissions.js';
const a = await hacher('MotDePasse-Test-1');
console.assert(await verifier('MotDePasse-Test-1', a.hash, a.sel), 'hash ok');
console.assert(!(await verifier('autre', a.hash, a.sel)), 'mauvais mdp refusé');
const tech = { permissions: ['reservation.voir_anonymisees'] };
console.assert(peut(tech, 'reservation.voir_anonymisees') && !peut(tech, 'reservation.voir_complet') && !peut(null, 'x'), 'permissions');
console.log('Tests auth/permissions : OK');
