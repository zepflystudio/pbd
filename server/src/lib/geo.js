// Geofence logic (pure functions — unit tested).
export function haversineM(lat1, lng1, lat2, lng2) {
  const R = 6371000, toR = (d) => (Number(d) * Math.PI) / 180;
  const dLat = toR(lat2 - lat1), dLng = toR(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toR(lat1)) * Math.cos(toR(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export const MAX_ACCURACY_M = 150;        // ignore fixes worse than this for in/out decisions
export const EXIT_BUFFER_M = 40;          // hysteresis: must be this far beyond radius to count as outside
export const EXIT_CONFIRM_POINTS = 2;     // consecutive outside fixes needed to mark out
export const STALE_MINUTES = 45;          // no fix for this long while inside → visit closed (signal lost)

/** Nearest site whose fence contains the point (distance ≤ radius). */
export function siteAt(point, sites) {
  let best = null;
  for (const s of sites) {
    if (s.lat === null || s.lng === null || s.lat === undefined) continue;
    const d = haversineM(point.lat, point.lng, s.lat, s.lng);
    if (d <= Number(s.radius_m) && (!best || d < best.d)) best = { site: s, d };
  }
  return best;
}

/**
 * Process one fix against the current state.
 * state: { site_id|null, outside_count, outside_since }
 * returns { state, events: [{kind:'in'|'out', site_id, at}] }
 */
export function evaluateFence(state, point, sites) {
  const st = { site_id: state?.site_id ?? null, outside_count: state?.outside_count ?? 0, outside_since: state?.outside_since ?? null };
  const events = [];
  if (point.accuracy !== null && point.accuracy !== undefined && Number(point.accuracy) > MAX_ACCURACY_M) return { state: st, events, ignored: true };
  const at = point.at;
  if (st.site_id) {
    const cur = sites.find((s) => s.id === st.site_id);
    const d = cur ? haversineM(point.lat, point.lng, cur.lat, cur.lng) : Infinity;
    if (d <= Number(cur?.radius_m ?? 0) + EXIT_BUFFER_M) {
      st.outside_count = 0; st.outside_since = null;
      return { state: st, events };
    }
    st.outside_count += 1;
    st.outside_since = st.outside_since || at;
    if (st.outside_count < EXIT_CONFIRM_POINTS) return { state: st, events };
    events.push({ kind: 'out', site_id: st.site_id, at: st.outside_since });
    st.site_id = null; st.outside_count = 0; st.outside_since = null;
  }
  const hit = siteAt(point, sites);
  if (hit) { st.site_id = hit.site.id; events.push({ kind: 'in', site_id: hit.site.id, at }); }
  return { state: st, events };
}
