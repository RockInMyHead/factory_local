'use strict';

// Inspect the hardware tenant only. The simulation tenant also uses board-15.
const { Client, host, port, config } = require('./lab.cjs');

function utc(value) {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(value || '');
  if (!m) throw new RangeError();
  const stamp = new Date(m[1] + 'Z');
  if (!Number.isFinite(stamp.getTime()) || stamp.toISOString().slice(0, 19) !== m[1]) {
    throw new RangeError();
  }
  return {
    order: m[1] + (m[2] || '').padEnd(9, '0'),
    sql: m[1].replace('T', ' ')
  };
}

function id(value) {
  if (value === null) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : String(value);
}

async function verify(trackerId, start, end) {
  const from = utc(start);
  const to = end === undefined ? null : utc(end);
  if (!trackerId || trackerId.trim() !== trackerId || trackerId.length > 80 ||
      (to && from.order > to.order)) throw new RangeError();

  const db = new Client({
    host, port, user: 'sclad', database: 'sclad', password: config().postgres,
    application_name: 'uwb-verify-live', connectionTimeoutMillis: 4000,
    options: '-c default_transaction_read_only=on -c statement_timeout=6000'
  });
  await db.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const tenant = await db.query('SELECT company_id FROM users WHERE login = $1', ['uwb-usb']);
    if (tenant.rowCount !== 1 || !tenant.rows[0].company_id) throw new Error('device_tenant');
    const company = tenant.rows[0].company_id;
    // created_at is UTC TEXT, truncated to seconds. Both boundary seconds
    // are included. Match point.id from each HTTP 201 for an exact comparison.
    const result = await db.query(`
      SELECT id, company_id, user_id, tracker_id, x, (to_jsonb(tp)->>'y')::double precision AS y,
             z, speed, accuracy, source, created_at
      FROM employee_tracking_points AS tp
      WHERE company_id=$1 AND tracker_id=$2 AND user_id IS NULL
        AND source <> 'demo-generator'
        AND created_at >= $3 AND ($4::text IS NULL OR created_at <= $4)
      ORDER BY id ASC`, [company, trackerId, from.sql, to?.sql ?? null]);
    await db.query('ROLLBACK');
    return {
      trackerId, companyId: id(company), fromUtc: from.sql, throughUtc: to?.sql ?? null,
      count: result.rowCount,
      points: result.rows.map(p => ({
        id: id(p.id), companyId: id(p.company_id), userId: id(p.user_id), trackerId: p.tracker_id,
        x: p.x, ...(p.y == null ? {} : {y:p.y}), z: p.z,
        speed: p.speed, accuracy: p.accuracy, source: p.source, createdAt: p.created_at
      }))
    };
  } finally {
    await db.end();
  }
}

module.exports = { verify };
if (require.main === module) {
  const args = process.argv.slice(2);
  const result = args.length === 2 || args.length === 3 ? verify(...args) : Promise.reject(new RangeError());
  result.then(data => console.log(JSON.stringify(data))).catch(err => {
    if (err instanceof RangeError) {
      console.error('Usage: node verify-live.cjs <trackerId> <utcIsoStart> [<utcIsoEnd>] (UTC ISO, ending Z)');
    } else {
      console.error('Cannot verify hardware tenant in local PostgreSQL.', err.code || '');
    }
    process.exitCode = 1;
  });
}
