export const webcamTools = [
  {
    name: 'list_missing_webcams',
    description: 'Return the complete resort catalog and current webcam links for an official webcam audit.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'save_official_webcam',
    description: 'Save a working HTTPS webcam page on the resort official website. Verify that the page displays an actual live image or video before calling.',
    inputSchema: {
      type: 'object', required: ['resortId','url'], additionalProperties: false,
      properties: { resortId: { type: 'string' }, url: { type: 'string' } }
    }
  }
];

export async function readResortWebcams(db) {
  const { results } = await db.prepare('SELECT resort_id AS id, url, checked_at AS checkedAt FROM resort_official_webcams').all();
  return results;
}

export async function listMissingWebcams(db, catalog) {
  const saved = new Map((await readResortWebcams(db)).map(row => [row.id, row.url]));
  return [...catalog.values()].map(({ id, name, officialWebsite, webcamUrl }) => ({
    id, name, officialWebsite, webcamUrl: saved.get(id) || webcamUrl
  }));
}

export async function saveOfficialWebcam(db, catalog, args) {
  const resort = catalog.get(args?.resortId);
  if (!resort?.officialWebsite) throw new Error('Resort is not eligible');
  const url = new URL(args?.url);
  const official = new URL(resort.officialWebsite);
  const hostname = address => address.hostname.replace(/^www\./, '');
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      hostname(url) !== hostname(official) ||
      (url.pathname === official.pathname && url.search === official.search && url.hash === official.hash)) {
    throw new Error('Expected a dedicated webcam link on the official site');
  }
  await db.prepare(`INSERT INTO resort_official_webcams VALUES (?, ?, ?)
    ON CONFLICT(resort_id) DO UPDATE SET url=excluded.url, checked_at=excluded.checked_at
  `).bind(resort.id, url.href, new Date().toISOString()).run();
}
