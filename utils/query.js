const AppError = require("./AppError");
const { STATUSES, CATEGORIES } = require("../models/Complaint");

const SEVERITIES = ["Low", "Medium", "High", "Critical"];

// Only accept plain strings from the request (blocks object injection like status[$ne]=x)
const str = (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

function oneOf(value, list, label) {
  if (value !== undefined && !list.includes(value)) throw new AppError(`Invalid ${label}`, 400);
  return value;
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Builds the MongoDB filter for staff complaint lists / map / export.
 * - officers are always limited to their own ward
 * - admins may pass ?ward=
 * Supported: ward, status, severity, category, from, to, open, olderThan, q (text, 24-char id, or the 6-character code like #AB12CD)
 */
function buildStaffFilter(user, query) {
  const filter = {};

  if (user.role === "officer") {
    if (!user.ward) filter._id = { $in: [] }; // officer with no ward sees nothing
    else filter.ward = user.ward;
  } else if (str(query.ward)) {
    filter.ward = str(query.ward);
  }

  const status = oneOf(str(query.status), STATUSES, "status");
  const severity = oneOf(str(query.severity), SEVERITIES, "severity");
  const category = oneOf(str(query.category), CATEGORIES, "category");
  if (status) filter.status = status;
  if (severity) filter.severity = severity;
  if (category) filter.category = category;

  const from = str(query.from);
  const to = str(query.to);
  if (from || to) {
    filter.createdAt = {};
    if (from) {
      const d = new Date(from);
      if (isNaN(d)) throw new AppError("Invalid 'from' date", 400);
      filter.createdAt.$gte = d;
    }
    if (to) {
      const d = new Date(to);
      if (isNaN(d)) throw new AppError("Invalid 'to' date", 400);
      d.setHours(23, 59, 59, 999); // include the whole 'to' day
      filter.createdAt.$lte = d;
    }
  }

  // "open" = not resolved; "olderThan" = reported more than N days ago (used by the dashboard's overdue tile)
  if (str(query.open) === "1" && !status) filter.status = { $ne: "Resolved" };
  const olderThan = parseInt(str(query.olderThan), 10);
  if (olderThan > 0 && olderThan <= 3650) {
    filter.createdAt = { ...(filter.createdAt || {}), $lt: new Date(Date.now() - olderThan * 24 * 60 * 60 * 1000) };
  }

  const q = str(query.q);
  if (q) {
    const rx = new RegExp(escapeRegex(q.slice(0, 60)), "i");
    const or = [{ description: rx }, { "location.address": rx }];
    if (/^[0-9a-f]{24}$/i.test(q)) or.push({ _id: q });
    // the short code in the SMS texts ("#AB12CD") = the last 6 characters of the complaint id
    const ref = q.replace(/^#/, "");
    if (/^[0-9a-f]{6}$/i.test(ref)) or.push({ $expr: { $regexMatch: { input: { $toString: "$_id" }, regex: `${ref}$`, options: "i" } } });
    filter.$or = or;
  }

  return filter;
}

module.exports = { str, oneOf, escapeRegex, buildStaffFilter, SEVERITIES };
