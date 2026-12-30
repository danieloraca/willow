const notes = [
  [
    'Birds',
    'Grey heron',
    'Look for a long, still silhouette where reeds meet open water. In flight a heron folds its neck into a loose S, trailing both legs behind it.',
  ],
  [
    'Birds',
    'Common kingfisher',
    'A quick streak of electric blue above a river might be a kingfisher. Watch low branches over clear pools for its next fishing perch.',
  ],
  [
    'Birds',
    'European robin',
    'A small woodland bird with an orange breast and a bright, rippling song. Listen for the pauses between short phrases at dusk.',
  ],
  [
    'Wildflowers',
    'Foxglove',
    'Tall spires of pink bells brighten woodland clearings. Watch bumblebees disappear into their spotted throats.',
  ],
  [
    'Wildflowers',
    'Wood anemone',
    'White star-shaped flowers spread across the forest floor in spring, making the most of the light before the tree canopy fills in.',
  ],
  [
    'Wildflowers',
    'Oxeye daisy',
    'Look for a single yellow disc fringed in white at the top of each slender stem. Often found in sunny summer meadows.',
  ],
  [
    'Mountains',
    'Reading a glacial valley',
    'Look across the valley for steep sides and a broad, rounded floor. Ice once filled these U-shaped spaces between mountain ridges.',
  ],
  [
    'Mountains',
    'Alpine lakes',
    'Small mountain lakes called tarns can fill bowls carved by glaciers. On calm mornings the sheltered water mirrors the surrounding peaks.',
  ],
  [
    'Mountains',
    'The tree line',
    'Near the upper edge of a mountain forest, look for wind-shaped trees crouching close to the ground before the open slopes begin.',
  ],
  [
    'Night sky',
    'Finding the North Star',
    'In the northern sky, follow the two outer stars of the Plough’s bowl from bottom to rim. Continue about five times that distance to Polaris.',
  ],
  [
    'Night sky',
    'The Milky Way',
    'From a dark hillside on a moonless night, let your eyes adjust. Look for a faint river of light stretching across the sky.',
  ],
  [
    'Night sky',
    'The crescent moon',
    'Look west just after sunset for a young crescent. Sometimes reflected light from Earth softly illuminates the rest of the lunar disc.',
  ],
  [
    'Trees',
    'White willow',
    'Long, narrow leaves flash silver as a breeze turns them over. Look for these water-loving trees along riverbanks and beside lakes.',
  ],
  [
    'Trees',
    'Scots pine',
    'Look up for warm orange bark high on the trunk. Evergreen needles grow in pairs, often with a slight twist along their length.',
  ],
  [
    'Trees',
    'English oak',
    'Rounded leaf lobes and acorns on long stalks are clues to this broad-crowned tree of parks and ancient woods.',
  ],
  [
    'Wildlife',
    'Red fox',
    'A long, bushy tail with a white tip can give away a fox slipping into the shadows. Look along field edges at dawn or dusk.',
  ],
  [
    'Wildlife',
    'Mountain hare',
    'Watch for dark ear tips above the heather. A mountain hare’s coat can turn almost completely white in winter.',
  ],
  [
    'Water',
    'A river’s bends',
    'Water wears away the outside of a bend while sand and gravel settle on the inside. Look for a crescent of pale stones opposite a steep bank.',
  ],
];

export const fieldGuide = ['Field guide', notes];

function normalize(value) {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .trim();
}

export function parseTitles(text) {
  const rows = text.trimEnd().split('\n');
  const titles = rows.map((row) => normalize(row.slice(0, row.lastIndexOf('\t'))));
  return { rows, titles };
}

// Fetch exactly one static file regardless of what (or whether) anyone searches.
export async function loadIndex() {
  try {
    const response = await fetch('/titles.tsv', {
      credentials: 'omit',
      redirect: 'error',
      mode: 'same-origin',
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok) return parseTitles(await response.text());
  } catch {
    // Fall back to the bundled field guide when the index is unavailable.
  }
  return null;
}

// Never build destinations from search text or even from a page title.
export function articleUrl(id) {
  if (!/^[1-9][0-9]*$/.test(id)) throw new Error('Invalid article ID');
  return 'https://simple.wikipedia.org/?curid=' + id;
}

function articles(index, phrase, terms) {
  if (!index || !terms.length) return [];
  const { rows, titles } = index;
  const best = [];
  const singular = phrase.length > 4 && phrase.endsWith('s') ? phrase.slice(0, -1) : phrase;
  // Check the most selective term first. Keep only a short list even for common words.
  const [first, ...rest] = terms.toSorted((a, b) => b.length - a.length);
  for (let i = 0; i < titles.length; i++) {
    const title = titles[i];
    let rank;
    if (title === phrase) rank = 0;
    else if (title === singular) rank = 1;
    else {
      if (!title.includes(first) || !rest.every((t) => title.includes(t))) continue;
      if (title.startsWith(phrase + ' ')) rank = 2;
      else if (title.endsWith(' ' + phrase)) rank = 3;
      else if (title.startsWith(phrase)) rank = 4;
      else if (title.includes(' ' + phrase + ' ')) rank = 5;
      else if (terms.every((t) => title.startsWith(t) || title.includes(' ' + t))) rank = 6;
      else if (first.length >= 3) rank = 7;
      else continue;
    }
    const score = rank * 1000 + title.length;
    if (best.length === 8 && score >= best[7].score) continue;
    best.push({ score, i });
    best.sort((a, b) => a.score - b.score);
    if (best.length > 8) best.pop();
  }
  return best.map(({ i }) => {
    const [title, id] = rows[i].split('\t');
    return ['Simple English Wikipedia', title, null, id];
  });
}

export function find(query, index) {
  const phrase = normalize(query);
  const terms = [...new Set(phrase.split(' ').filter(Boolean))];
  const matches = articles(index, phrase, terms);
  const local =
    terms.length && terms[0].length > 1
      ? notes.filter((note) => {
          const text = normalize(note.join(' '));
          return terms.every((term) => text.includes(term));
        })
      : [];
  if (matches.length || local.length) {
    return [index ? 'Search results' : 'Field guide results', [...matches, ...local.slice(0, 3)]];
  }
  return [
    index ? 'No matches · Explore instead' : 'Field guide · Explore instead',
    [notes[0], notes[7], notes[12]],
  ];
}
