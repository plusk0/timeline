/* TL.time — UTC-naive time handling: parsing, formatting, calendar maths, axis ticks, snapping.
 * All times are milliseconds; "2026-03-01 14:30" === Date.UTC(2026, 2, 1, 14, 30).
 * Years before 1970, years 0..99 and negative years are supported (setUTCFullYear avoids
 * the Date.UTC "0..99 means 1900+" quirk). */
(function () {
  "use strict";
  var TL = (typeof window !== "undefined" ? window : globalThis).TL =
    (typeof window !== "undefined" ? window : globalThis).TL || {};

  var MIN = 60000, HOUR = 3600000, DAY = 86400000;
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August",
    "September", "October", "November", "December"];
  var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  /** Build a UTC-naive timestamp; month is 0-based. Works for any year. */
  function mk(y, mo, d, h, mi, s) {
    var dt = new Date(0);
    dt.setUTCFullYear(y, mo || 0, d == null ? 1 : d);
    dt.setUTCHours(h || 0, mi || 0, s || 0, 0);
    return dt.getTime();
  }

  function parts(ms) {
    var d = new Date(ms);
    return {
      y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(),
      h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), wd: d.getUTCDay()
    };
  }

  function daysInMonth(y, mo) {
    return new Date(mk(y, mo + 1, 0)).getUTCDate();
  }

  function pad(n, w) {
    var s = String(Math.abs(n));
    while (s.length < (w || 2)) s = "0" + s;
    return s;
  }

  function yearStr(y) {
    return y < 0 ? "-" + pad(y, 4) : pad(y, 4);
  }

  /** Earliest/latest representable time (JS Date range). */
  var MIN_T = -8.64e15, MAX_T = 8.64e15;
  /** Keep a time inside [MIN_T, MAX_T] (null and NaN pass through unchanged). */
  function clamp(t) { return t == null || t !== t ? t : Math.min(MAX_T, Math.max(MIN_T, t)); }

  function valid(y, mo, d, h, mi, s) {
    if (!isFinite(y) || mo < 0 || mo > 11) return false;
    if (d < 1 || d > daysInMonth(y, mo)) return false;
    if (h < 0 || h > 23 || mi < 0 || mi > 59 || s < 0 || s > 59) return false;
    return true;
  }

  var RE_ISO = /^(-?\d{1,6})(?:-(\d{1,2})(?:-(\d{1,2})(?:(?:[ T]|,\s*)(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?)?)?\s*Z?$/i;
  var RE_DE = /^(\d{1,2})\.(\d{1,2})\.(-?\d{1,6})(?:(?:,?\s+)(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

  /** Parse a user/date string into ms, or null if it is not a valid date. */
  function parse(str) {
    if (str == null) return null;
    if (typeof str === "number") return isFinite(str) && str >= MIN_T && str <= MAX_T ? str : null;
    var s = String(str).trim().replace(/\s+(Uhr|h)$/i, "");
    if (!s) return null;
    var m = RE_ISO.exec(s), y, mo, d, h, mi, se;
    if (m) {
      y = +m[1]; mo = m[2] ? +m[2] - 1 : 0; d = m[3] ? +m[3] : 1;
      h = m[4] ? +m[4] : 0; mi = m[5] ? +m[5] : 0; se = m[6] ? +m[6] : 0;
    } else if ((m = RE_DE.exec(s))) {
      d = +m[1]; mo = +m[2] - 1; y = +m[3];
      // DD.MM.YY as in Excel: 00–29 is 2000–2029, 30–99 is 1930–1999 ("15.12.0026" stays year 26)
      if (/^\d\d$/.test(m[3])) y += y < 30 ? 2000 : 1900;
      h = m[4] ? +m[4] : 0; mi = m[5] ? +m[5] : 0; se = m[6] ? +m[6] : 0;
    } else {
      return null;
    }
    if (!valid(y, mo, d, h, mi, se)) return null;
    var t = mk(y, mo, d, h, mi, se);
    return isFinite(t) ? t : null;             // outside the JS Date range (~±275 000 years)
  }

  /** Format ms. mode: "input" (default), "full", "date", "short". */
  function format(ms, mode) {
    if (ms == null || !isFinite(ms)) return "";
    var p = parts(ms);
    var date = yearStr(p.y) + "-" + pad(p.mo + 1) + "-" + pad(p.d);
    var clock = pad(p.h) + ":" + pad(p.mi) + (p.s ? ":" + pad(p.s) : "");
    var midnight = !p.h && !p.mi && !p.s;
    switch (mode) {
      case "full": return date + " " + clock;
      case "date": return date;
      case "short":
        return p.d + " " + MONTHS[p.mo] + " " + p.y + (midnight ? "" : " " + clock);
      default:
        return midnight ? date : date + " " + clock;
    }
  }

  /** Human-readable duration, top two units: "2 h 15 min", "3 d 4 h", "1 y 35 d". */
  function formatDuration(ms) {
    ms = Math.abs(Math.round(ms || 0));
    if (ms < MIN) return Math.round(ms / 1000) + " s";
    var units = [["y", 365 * DAY], ["d", DAY], ["h", HOUR], ["min", MIN]];
    var out = [];
    for (var i = 0; i < units.length && out.length < 2; i++) {
      var n = Math.floor(ms / units[i][1]);
      if (n > 0 || out.length) {
        if (n > 0) out.push(n + " " + units[i][0]);
        ms -= n * units[i][1];
        if (out.length && n === 0) break; // "1 y" rather than "1 y 0 d"
      }
    }
    return out.join(" ") || "0 min";
  }

  // ---- calendar maths -------------------------------------------------------------------

  var APPROX = { minute: MIN, hour: HOUR, day: DAY, week: 7 * DAY, month: 30.436875 * DAY, year: 365.2425 * DAY };

  var UNITS = [];
  [["minute", [1, 2, 5, 10, 15, 30]], ["hour", [1, 2, 3, 6, 12]], ["day", [1, 2]], ["week", [1]],
    ["month", [1, 2, 3, 6]], ["year", [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]]]
    .forEach(function (u) {
      u[1].forEach(function (step) {
        UNITS.push({ key: step + u[0], unit: u[0], step: step, approx: APPROX[u[0]] * step });
      });
    });

  function floorDiv(a, b) { return Math.floor(a / b) * b; }

  /** Floor ms to the start of a unit*step boundary (calendar-aware for week/month/year). */
  function floor(ms, unit, step) {
    step = step || 1;
    switch (unit) {
      case "minute": return floorDiv(ms, MIN * step);
      case "hour": return floorDiv(ms, HOUR * step);
      case "day": return floorDiv(ms, DAY * step);
      case "week": {
        var days = Math.floor(ms / DAY);
        var mon = ((days + 3) % 7 + 7) % 7;          // 1970-01-01 was a Thursday
        return (days - mon) * DAY;
      }
      case "month": {
        var p = parts(ms), total = p.y * 12 + p.mo;
        total = floorDiv(total, step);
        return mk(Math.floor(total / 12), ((total % 12) + 12) % 12, 1);
      }
      case "year": {
        var y = parts(ms).y;
        return mk(floorDiv(y, step), 0, 1);
      }
    }
    throw new Error("Unknown unit " + unit);
  }

  /** Add n units (calendar-aware; month ends are clamped, e.g. 31 Jan + 1 month = 28/29 Feb). */
  function add(ms, unit, n) {
    switch (unit) {
      case "minute": return ms + n * MIN;
      case "hour": return ms + n * HOUR;
      case "day": return ms + n * DAY;
      case "week": return ms + n * 7 * DAY;
      case "month": case "year": {
        var p = parts(ms);
        var total = p.y * 12 + p.mo + (unit === "year" ? 12 * n : n);
        var y = Math.floor(total / 12), mo = ((total % 12) + 12) % 12;
        return mk(y, mo, Math.min(p.d, daysInMonth(y, mo)), p.h, p.mi, p.s);
      }
    }
    throw new Error("Unknown unit " + unit);
  }

  // ---- axis ticks -----------------------------------------------------------------------

  function majorFor(u) {
    switch (u.unit) {
      case "minute": case "hour": return { unit: "day", step: 1 };
      case "day": case "week": return { unit: "month", step: 1 };
      case "month": return { unit: "year", step: 1 };
      default: {
        var s = u.step < 10 ? 10 : u.step < 100 ? 100 : u.step < 1000 ? 1000 : 10000;
        return { unit: "year", step: s };
      }
    }
  }

  function minorLabel(t, unit) {
    var p = parts(t);
    switch (unit) {
      case "minute": case "hour": return pad(p.h) + ":" + pad(p.mi);
      case "day": return WEEKDAYS[p.wd] + " " + p.d;
      case "week": return p.d + " " + MONTHS[p.mo];
      case "month": return MONTHS[p.mo];
      default: return String(p.y);
    }
  }

  function majorLabel(t, major) {
    var p = parts(t);
    switch (major.unit) {
      case "day": return WEEKDAYS[p.wd] + " " + p.d + " " + MONTHS[p.mo] + " " + p.y;
      case "month": return MONTHS_LONG[p.mo] + " " + p.y;
      default: return major.step === 10 ? p.y + "s" : String(p.y);   // "1960s"; centuries as "1900"
    }
  }

  /** Two-tier axis for [start,end] over widthPx. major[0] may lie before start: it carries the
   *  context label for the left edge (the UI can pin it). */
  function ticks(start, end, widthPx, minMinorPx) {
    minMinorPx = minMinorPx || 60;
    var res = { minor: [], major: [], minorUnit: null, majorUnit: null };
    if (!(end > start) || !(widthPx > 0)) return res;
    var msPerPx = (end - start) / widthPx;
    var u = UNITS[UNITS.length - 1];
    for (var i = 0; i < UNITS.length; i++) {
      if (UNITS[i].approx / msPerPx >= minMinorPx) { u = UNITS[i]; break; }
    }
    var major = majorFor(u);
    res.minorUnit = { unit: u.unit, step: u.step };
    res.majorUnit = major;
    var t = floor(start, u.unit, u.step), guard = 0;
    while (t <= end && guard++ < 5000) {
      if (t >= start) res.minor.push({ t: t, label: minorLabel(t, u.unit) });
      // step from the boundary to avoid drift with clamped month days
      t = u.unit === "week" ? add(t, "week", 1) : floor(add(t, u.unit, u.step), u.unit, u.step);
    }
    t = floor(start, major.unit, major.step); guard = 0;
    while (t <= end && guard++ < 5000) {
      res.major.push({ t: t, label: majorLabel(t, major) });
      t = floor(add(t, major.unit, major.step), major.unit, major.step);
    }
    return res;
  }

  // ---- snapping -------------------------------------------------------------------------

  var SNAP_FIXED = {
    "1min": { unit: "minute", step: 1 }, "15min": { unit: "minute", step: 15 },
    "1h": { unit: "hour", step: 1 }, "1d": { unit: "day", step: 1 },
    "1mo": { unit: "month", step: 1 }, "1y": { unit: "year", step: 1 }
  };
  var SNAP_AUTO = [["minute", 1], ["minute", 5], ["minute", 15], ["minute", 30], ["hour", 1],
    ["hour", 6], ["day", 1], ["month", 1], ["year", 1], ["year", 10], ["year", 100], ["year", 1000]];
  var SNAP_OPTIONS = [
    { key: "auto", label: "Auto" }, { key: "off", label: "Off" }, { key: "1min", label: "1 minute" },
    { key: "15min", label: "15 minutes" }, { key: "1h", label: "1 hour" }, { key: "1d", label: "1 day" },
    { key: "1mo", label: "1 month" }, { key: "1y", label: "1 year" }];

  /** Snap step for a setting at the current zoom (msPerPx), or null for no snapping. */
  function snapStep(setting, msPerPx) {
    if (!setting || setting === "off") return null;
    if (SNAP_FIXED[setting]) return SNAP_FIXED[setting];
    for (var i = 0; i < SNAP_AUTO.length; i++) {
      var s = SNAP_AUTO[i];
      if (APPROX[s[0]] * s[1] / msPerPx >= 8) return { unit: s[0], step: s[1] };
    }
    var last = SNAP_AUTO[SNAP_AUTO.length - 1];
    return { unit: last[0], step: last[1] };
  }

  /** Round ms to the nearest snap boundary. */
  function snap(ms, setting, msPerPx) {
    var st = snapStep(setting, msPerPx);
    if (!st) return Math.round(ms);
    var lo = floor(ms, st.unit, st.step);
    var hi = floor(add(lo, st.unit, st.step), st.unit, st.step);
    if (hi <= lo) hi = add(lo, st.unit, st.step);
    // near the ends of time a boundary may not be representable: keep the time as it is
    if (!isFinite(lo) || !isFinite(hi)) return clamp(Math.round(ms));
    return ms - lo < hi - ms ? lo : hi;
  }

  TL.time = {
    MIN: MIN, HOUR: HOUR, DAY: DAY, MIN_T: MIN_T, MAX_T: MAX_T, clamp: clamp, MONTHS: MONTHS, MONTHS_LONG: MONTHS_LONG, WEEKDAYS: WEEKDAYS,
    UNITS: UNITS, SNAP_OPTIONS: SNAP_OPTIONS,
    mk: mk, parts: parts, daysInMonth: daysInMonth,
    parse: parse, format: format, formatDuration: formatDuration,
    floor: floor, add: add, ticks: ticks, snapStep: snapStep, snap: snap
  };
})();
