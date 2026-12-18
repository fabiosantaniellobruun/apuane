// Italian is written in the page; English replaces text nodes and aria-labels by exact match.
const EN = {
  'Apuane dal mare': 'The Apuan Alps from the sea',
  'Le Alpi Apuane viste dal mare. Trascina per guardarti intorno.': 'The Apuan Alps seen from the sea. Drag to look around.',
  'Carico rilievo e dati…': 'Loading terrain and data…',
  'Lingua dei controlli': 'Language',
  'Barca': 'Boat',
  'Lungo la costa': 'Along the coast',
  'Distanza dalla riva': 'Distance from shore',
  'Occhi sul mare': 'Eye height above sea',
  'Obiettivo (FOV verticale)': 'Lens (vertical FOV)',
  'Dondolio e onde': 'Rocking and waves',
  'Velocità': 'Speed',
  'Direzione': 'Heading',
  'verso Viareggio (SE)': 'towards Viareggio (SE)',
  'verso Bocca di Magra (NW)': 'towards Bocca di Magra (NW)',
  'Riflessi sul mare': 'Reflections on the sea',
  'Luce': 'Light',
  'Colori della luce': 'Light colours',
  "Automatici (dall'altezza del sole)": 'Automatic (from sun height)',
  'Foschia': 'Haze',
  'Nuvole': 'Clouds',
  'Tipo': 'Type',
  'nessuna': 'none',
  'Qualità': 'Quality',
  'Veloce (passo lungo)': 'Fast (long steps)',
  'Media': 'Medium',
  'Alta (lenta)': 'High (slow)',
  'Forma (seme)': 'Shape (seed)',
  'Forma casuale a ogni caricamento': 'Random shape on every load',
  'Posizione lungo la costa': 'Position along the coast',
  'Distanza dalla costa': 'Distance from the coast',
  'Quota': 'Altitude',
  'Dimensione': 'Size',
  'Estensione (strati e mare di nubi)': 'Extent (layers and sea of clouds)',
  'Densità': 'Density',
  'Erosione': 'Erosion',
  'Velocità del vento': 'Wind speed',
  'Taglio del vento': 'Wind shear',
  'Convezione': 'Convection',
  'Vortici': 'Eddies',
  'Diffusione della luce': 'Light scattering',
  'Raggi di luce': 'Light rays',
  'Momento': 'Time',
  'Adesso': 'Now',
  'Libero': 'Free',
  'Giorno': 'Day',
  'Scegli la data dal calendario': 'Pick the date from the calendar',
  'Ora': 'Hour',
  'Tempo': 'Time flow',
};

export let lang = localStorage.getItem('lang') ?? (navigator.language.startsWith('it') ? 'it' : 'en');
export const tr = (it, en) => lang === 'en' ? en : it;

const original = new WeakMap();
export function translate(next = lang) {
  lang = next;
  localStorage.setItem('lang', lang);
  document.documentElement.lang = lang;
  document.title = tr('Apuane dal mare', EN['Apuane dal mare']);
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) {
    if (!original.has(n)) {
      if (!(n.data.trim() in EN)) continue;
      original.set(n, n.data);
    }
    const it = original.get(n);
    n.data = lang === 'en' ? it.replace(it.trim(), EN[it.trim()]) : it;
  }
  for (const el of document.querySelectorAll('[aria-label]')) {
    el.dataset.it ??= el.getAttribute('aria-label');
    el.setAttribute('aria-label', tr(el.dataset.it, EN[el.dataset.it] ?? el.dataset.it));
  }
}
