export const DEFAULT_TABLE_RESPONSE = Object.freeze({ rolling: 0.23, cushion: 0.98, bed: 0.50 });
export const TABLE_RESPONSE_LIMITS = Object.freeze({
  rolling: Object.freeze([0.07, 0.45]),
  cushion: Object.freeze([0.52, 1]),
  bed: Object.freeze([0.25, 0.85]),
});

function makeTable({ id, name, outerLength, outerWidth, cornerMouth, sideMouth, pocketNote }) {
  const length = 2.54;
  const width = 1.26;
  return Object.freeze({
    id, name, length, width, outerLength, outerWidth,
    radius: 0.028575,
    cornerMouth, sideMouth, pocketNote,
    response: DEFAULT_TABLE_RESPONSE,
    pockets: Object.freeze([-width / 2, width / 2].flatMap(z =>
      [-length / 2, 0, length / 2].map(x => Object.freeze({ x, z })),
    )),
  });
}

export const TABLES = Object.freeze({
  duya: makeTable({
    id: 'duya',
    name: '独牙 I',
    outerLength: 2.82,
    outerWidth: 1.55,
    cornerMouth: 0.085,
    sideMouth: 0.090,
    pocketNote: '袋口为参考值',
  }),
});

export const DEFAULT_TABLE = TABLES.duya;

export function breakLineX(table) {
  return -table.length / 4;
}

export function withPocketMouths(table, cornerMm, sideMm) {
  if (![cornerMm, sideMm].every(mm => Number.isInteger(mm) && mm >= 76 && mm <= 105)) return table;
  if (table.cornerMouth === cornerMm / 1000 && table.sideMouth === sideMm / 1000) return table;
  return Object.freeze({
    ...table,
    cornerMouth: cornerMm / 1000,
    sideMouth: sideMm / 1000,
    pocketNote: '使用手动校准的口宽',
  });
}

export function withTableResponse(table, changes) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return table;
  const baseline = table.response ?? DEFAULT_TABLE_RESPONSE;
  const response = { ...baseline };
  for (const [key, value] of Object.entries(changes)) {
    if (!Object.hasOwn(TABLE_RESPONSE_LIMITS, key)) return table;
    const [low, high] = TABLE_RESPONSE_LIMITS[key];
    if (!Number.isFinite(value) || value < low || value > high) return table;
    response[key] = value;
  }
  if (Object.keys(response).every(key => response[key] === baseline[key])) return table;
  return Object.freeze({ ...table, response: Object.freeze(response) });
}

export function serializeTableProfile(table) {
  return JSON.stringify({
    cornerMm: Math.round(table.cornerMouth * 1000),
    sideMm: Math.round(table.sideMouth * 1000),
    response: table.response,
  });
}

export function restoreTableProfile(preset, serialized) {
  try {
    const saved = JSON.parse(serialized);
    if (!saved || typeof saved !== 'object') return preset;
    const mouths = withPocketMouths(preset, saved.cornerMm, saved.sideMm);
    return withTableResponse(mouths, saved.response);
  } catch {
    return preset;
  }
}
