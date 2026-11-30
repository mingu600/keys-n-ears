// Dev-only: verifies every seed song's YouTube id is embeddable via oEmbed.
// Usage: node scripts/check-youtube.mjs   (exit 1 if any FAIL)
import { readFile } from 'node:fs/promises';

const files = JSON.parse(await readFile('data/seeds/index.json', 'utf8'));
const songs = [];
for (const f of files) songs.push(...JSON.parse(await readFile(`data/seeds/${f}`, 'utf8')));

let fails = 0, ok = 0, nulls = 0;
for (const s of songs) {
  const id = s.youtube?.id;
  if (!id) { nulls++; console.log(`NULL ${s.title}`); continue; }
  const url = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${id}&format=json`;
  try {
    const res = await fetch(url);
    if (res.ok) {
      const j = await res.json();
      ok++;
      console.log(`OK  ${id} ${s.title} | ${j.title} — ${j.author_name}`);
    } else { fails++; console.log(`FAIL ${id} ${s.title} ${res.status}`); }
  } catch (e) { fails++; console.log(`FAIL ${id} ${s.title} ${e.message}`); }
}
console.log(`\n${ok} OK, ${fails} FAIL, ${nulls} null`);
process.exit(fails ? 1 : 0);
