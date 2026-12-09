/** Açılışta yüklenen örnek: 3+1 daire, güneyde balkon. Kapı/pencereler motor tarafından eklenir. */
import { emptyPlan, createRoom } from './model.js';

export function samplePlan() {
  const p = emptyPlan('Örnek 3+1 daire');
  const add = (id, type, x, y, w, d, name) => p.rooms.push(createRoom(type, { id, x, y, w, d, ...(name ? { name } : {}) }));
  add('yatak', 'yatak', 0, 0, 3.8, 5.2, 'Ebeveyn Yatak');
  add('ebanyo', 'ebanyo', 3.8, 0, 1.9, 2.2, 'Ebeveyn Banyo');
  add('kiler', 'kiler', 3.8, 2.2, 1.9, 1.6, 'Kiler');
  add('antre', 'antre', 5.7, 0, 1.8, 3.8);
  add('wc', 'wc', 7.5, 0, 2.1, 1.5);
  add('banyo', 'banyo', 7.5, 1.5, 2.1, 2.3);
  add('cocuk', 'cocuk', 9.6, 0, 3.0, 5.2);
  add('koridor', 'koridor', 3.8, 3.8, 5.8, 1.4);
  add('salon', 'salon', 0, 5.2, 5.4, 4.4);
  add('mutfak', 'mutfak', 5.4, 5.2, 2.8, 4.4);
  add('calisma', 'calisma', 8.2, 5.2, 4.4, 3.4);
  add('balkon', 'balkon', 2.4, 9.6, 5.8, 1.5);
  return p;
}
