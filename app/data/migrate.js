const pool = '2'.repeat(44)

export function preview(m, mode = 'pending') {
  const graduated = mode === 'done', pair = graduated ? pool : m.dbc
  const curve = { ...m.curve, graduated, pool: pair, progress: 1, raisedSol: m.curve.graduationSol, migrationPending: !graduated }
  return { ...m, curve, pair, graduated, venue: graduated ? 'DAMM v2' : 'Meteora DBC', draftMigration: mode }
}
