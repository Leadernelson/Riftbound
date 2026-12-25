import fs from 'fs';
import path from 'path';

const CARD_URL = 'https://huggingface.co/datasets/Wysme/riftbound-cards/resolve/main/cards.json';
const OUT_DIR = path.join(process.cwd(), 'public', 'data');
const OUT_FILE = path.join(OUT_DIR, 'cards.json');

async function main() {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

  const res = await fetch(CARD_URL);
  if (!res.ok) throw new Error(`Fetch failed: ${res.status} ${res.statusText}`);
  const cards = await res.json();

  // Normalize: keep fields needed for OCR matching + deck building + display
  const normalized = cards.map(c => ({
    id: c.cardCode,                          // e.g. rad-sp1-005  (unique printing id)
    set: c.setCode,                          // e.g. rad / ogn / unf
    number: c.cardNumber,                    // e.g. sp1-005 / 030
    name: c.fullName || c.name,              // e.g. Ahri, Confident
    shortName: c.name,                       // e.g. Ahri
    subtitle: c.subtitle,
    type: c.cardType,                        // Unit / Spell / Gear / Rune / Legend / Battlefield
    types: c.cardTypeLabels || [],
    domain: c.domain,                        // primary domain
    domains: c.domains || [],                // all domains
    energy: c.energy,
    power: c.power,
    might: c.might,
    rarity: c.rarity,
    image: c.imageUrl,
    sourceUrl: c.sourceUrl,
    tags: c.tags || [],
    unique: /\[Unique\]/i.test(`${c.abilityEffective || ''}\n${c.abilityOriginal || ''}`),
  }));

  fs.writeFileSync(OUT_FILE, JSON.stringify(normalized, null, 2));
  console.log(`Wrote ${normalized.length} cards to ${OUT_FILE}`);
}

main().catch(e => { console.error(e); process.exit(1); });
