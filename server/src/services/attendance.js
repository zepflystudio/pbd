import { attendanceAmount, lateMinutes } from '../lib/calc/payroll.js';
import { parse, z, zDate, zId, checkDihadi, getLimits } from '../lib/validate.js';
import { assertSite } from '../middleware/auth.js';
import { assertEditable } from '../lib/guard.js';
import { insertRow, updateRow } from '../lib/crud.js';
import { audit } from '../lib/audit.js';
import { bad } from '../lib/errors.js';
import { emit } from './events.js';
import { istTime } from '../lib/dates.js';

export const attendanceSchema = z.object({
  site_id: zId,
  date: zDate,
  entries: z.array(z.object({
    employee_id: zId,
    status: z.enum(['P', 'H', 'A']),
    ot_hours: z.coerce.number().min(0).max(12).optional().default(0),
    rate: z.coerce.number().optional(),
    in_time: z.string().regex(/^\d{2}:\d{2}$/).optional().nullable(),
    note: z.string().max(200).optional().nullable(),
  })).min(1, 'Kam se kam ek worker').max(300),
});

/**
 * Save (upsert) attendance for one site/day. Same function is used by the form, AI confirm and GPS.
 * Amount is always computed here from the rate snapshot — never taken from the client.
 */
export async function saveAttendance(db, ctx, input, { source } = {}) {
  const data = parse(attendanceSchema, input);
  assertSite(ctx, data.site_id);
  await assertEditable(db, { ...ctx, mode: 'create' }, { site_id: data.site_id, dates: [data.date] });
  const lim = getLimits();
  const ids = data.entries.map((e) => e.employee_id);
  if (new Set(ids).size !== ids.length) throw bad('Ek worker do baar hai');
  const emps = new Map((await db.many('SELECT * FROM employees WHERE id = ANY($1::int[])', [ids])).map((e) => [e.id, e]));
  const saved = [];
  for (const e of data.entries) {
    const emp = emps.get(e.employee_id);
    if (!emp || !emp.active) throw bad(`Worker #${e.employee_id} nahi mila`);
    const rate = e.rate !== undefined && e.rate !== null && e.rate !== '' ? Number(e.rate) : Number(emp.dihadi_rate);
    const labour = ['mistri', 'beldar', 'helper', 'operator', 'driver', 'chowkidar'].includes(emp.type);
    if (e.status !== 'A' && (labour || rate > 0)) checkDihadi(rate);
    if (Number(e.ot_hours) > lim.ot_hours_max) throw bad(`Overtime ${lim.ot_hours_max} ghante se zyada nahi`, { field: 'ot_hours' });
    const amount = attendanceAmount({ status: e.status, rate, ot_hours: e.ot_hours, ot_rate: emp.ot_rate });
    const late = e.in_time ? lateMinutes(e.in_time, String(emp.shift_start).slice(0, 5)) : 0;
    const inTs = e.in_time ? new Date(`${data.date}T${e.in_time}:00+05:30`) : undefined;
    const row = {
      site_id: data.site_id, employee_id: e.employee_id, date: data.date, status: e.status,
      ot_hours: e.ot_hours || 0, rate, ot_rate: Number(emp.ot_rate) || 0, amount, late_minutes: late,
      in_time: inTs, note: e.note ?? null, source: source || (ctx.source === 'ai' ? 'ai' : 'manual'),
    };
    const old = await db.one('SELECT * FROM attendance WHERE employee_id=$1 AND date=$2 FOR UPDATE', [e.employee_id, data.date]);
    let out;
    if (old) {
      if (old.site_id !== data.site_id) {
        assertSite(ctx, old.site_id);
      }
      out = await updateRow(db, 'attendance', old.id, { ...row, in_time: inTs ?? old.in_time, updated_at: new Date() });
      await audit(db, ctx, { action: 'update', entity: 'attendance', entity_id: out.id, site_id: out.site_id, old, value: out });
      emit('attendance.updated', out);
    } else {
      out = await insertRow(db, 'attendance', { ...row, created_by: ctx.user?.id ?? null });
      await audit(db, ctx, { action: 'create', entity: 'attendance', entity_id: out.id, site_id: out.site_id, value: out });
      emit('attendance.created', out);
    }
    saved.push(out);
  }
  return { saved: saved.length, rows: saved };
}

/** GPS: mark present on site entry (creates row if none), set out_time on exit. */
export async function gpsMark(db, ctx, { employee, site_id, at, kind }) {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(at);
  const old = await db.one('SELECT * FROM attendance WHERE employee_id=$1 AND date=$2', [employee.id, date]);
  if (kind === 'in') {
    if (old) {
      if (!old.in_time) {
        const late = lateMinutes(istTime(at), String(employee.shift_start).slice(0, 5));
        const out = await updateRow(db, 'attendance', old.id, { in_time: at, late_minutes: late, updated_at: new Date() });
        await audit(db, ctx, { action: 'update', entity: 'attendance', entity_id: old.id, site_id: old.site_id, old, value: out });
      }
      return old;
    }
    const rate = Number(employee.dihadi_rate);
    const row = await insertRow(db, 'attendance', {
      site_id, employee_id: employee.id, date, status: 'P', ot_hours: 0, rate, ot_rate: Number(employee.ot_rate) || 0,
      amount: attendanceAmount({ status: 'P', rate, ot_hours: 0 }), in_time: at,
      late_minutes: lateMinutes(istTime(at), String(employee.shift_start).slice(0, 5)), source: 'gps',
    });
    await audit(db, ctx, { action: 'create', entity: 'attendance', entity_id: row.id, site_id, value: row });
    emit('attendance.created', row);
    return row;
  }
  if (kind === 'out' && old && old.site_id === site_id) {
    const out = await updateRow(db, 'attendance', old.id, { out_time: at, updated_at: new Date() });
    await audit(db, ctx, { action: 'update', entity: 'attendance', entity_id: old.id, site_id, old, value: out });
    return out;
  }
  return old;
}
