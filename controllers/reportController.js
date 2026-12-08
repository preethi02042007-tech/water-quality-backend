const mongoose = require("mongoose");
const { Complaint, StatusUpdate } = require("../models");
const { STATUSES, CATEGORIES } = require("../models/Complaint");
const { str, buildStaffFilter, SEVERITIES } = require("../utils/query");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");

const TZ = process.env.APP_TZ || "Asia/Kolkata";
const OVERDUE_DAYS = Number(process.env.OVERDUE_DAYS) || 7;
const DAY = 24 * 60 * 60 * 1000;

// Scope for analytics: officers -> own ward, admins -> optional ?ward=
function wardScope(user, query) {
  if (user.role === "officer") {
    return user.ward ? { ward: new mongoose.Types.ObjectId(String(user.ward)) } : { _id: { $in: [] } };
  }
  const w = str(query.ward);
  if (!w) return {};
  if (!mongoose.isValidObjectId(w)) throw new AppError("Invalid ward", 400);
  return { ward: new mongoose.Types.ObjectId(w) };
}

const dayKey = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d); // YYYY-MM-DD

// GET /api/reports/summary?ward=
exports.summary = asyncHandler(async (req, res) => {
  const scope = wardScope(req.user, req.query);
  const now = Date.now();
  const overdueBefore = new Date(now - OVERDUE_DAYS * DAY);
  const since = new Date(now - 29 * DAY);
  since.setHours(0, 0, 0, 0);

  const [agg] = await Complaint.aggregate([
    { $match: scope },
    {
      $facet: {
        total: [{ $count: "n" }],
        byStatus: [{ $group: { _id: "$status", n: { $sum: 1 } } }],
        byCategory: [{ $group: { _id: "$category", n: { $sum: 1 } } }],
        bySeverity: [{ $group: { _id: "$severity", n: { $sum: 1 } } }],
        byWard: [
          { $group: { _id: "$ward", total: { $sum: 1 }, open: { $sum: { $cond: [{ $ne: ["$status", "Resolved"] }, 1, 0] } } } },
          { $lookup: { from: "wards", localField: "_id", foreignField: "_id", as: "w" } },
          { $project: { _id: 0, id: "$_id", name: { $ifNull: [{ $arrayElemAt: ["$w.name", 0] }, "Unknown"] }, total: 1, open: 1 } },
          { $sort: { total: -1, name: 1 } },
        ],
        resolution: [
          { $match: { status: "Resolved", resolvedAt: { $ne: null } } },
          { $group: { _id: null, avgMs: { $avg: { $subtract: ["$resolvedAt", "$createdAt"] } }, n: { $sum: 1 } } },
        ],
        overdue: [{ $match: { status: { $ne: "Resolved" }, createdAt: { $lt: overdueBefore } } }, { $count: "n" }],
        daily: [
          { $match: { createdAt: { $gte: since } } },
          { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: TZ } }, n: { $sum: 1 } } },
        ],
      },
    },
  ]);

  const total = agg.total[0]?.n || 0;
  const statusMap = Object.fromEntries(agg.byStatus.map((x) => [x._id, x.n]));
  const byStatus = STATUSES.map((s) => ({ label: s, value: statusMap[s] || 0 }));
  const resolved = statusMap["Resolved"] || 0;

  const catMap = Object.fromEntries(agg.byCategory.map((x) => [x._id, x.n]));
  const sevMap = Object.fromEntries(agg.bySeverity.map((x) => [x._id, x.n]));

  // complaints that were ever reopened (from the history log)
  const reopenedIds = await StatusUpdate.distinct("complaint", { status: "Reopened" });
  const reopened = reopenedIds.length ? await Complaint.countDocuments({ ...scope, _id: { $in: reopenedIds } }) : 0;

  const dailyMap = Object.fromEntries(agg.daily.map((x) => [x._id, x.n]));
  const daily = [];
  for (let i = 29; i >= 0; i--) {
    const k = dayKey(new Date(now - i * DAY));
    daily.push({ date: k, count: dailyMap[k] || 0 });
  }

  res.json({
    success: true,
    total,
    open: total - resolved,
    resolved,
    overdue: agg.overdue[0]?.n || 0,
    overdueDays: OVERDUE_DAYS,
    avgResolutionHours: agg.resolution[0] ? Math.round((agg.resolution[0].avgMs / 3600000) * 10) / 10 : null,
    reopenRate: total ? Math.round((reopened / total) * 1000) / 1000 : 0,
    reopened,
    byStatus,
    byCategory: CATEGORIES.map((c) => ({ label: c, value: catMap[c] || 0 })),
    bySeverity: SEVERITIES.map((s) => ({ label: s, value: sevMap[s] || 0 })),
    byWard: req.user.role === "admin" ? agg.byWard : undefined,
    daily,
  });
});

// GET /api/reports/map?...same filters as the list...
exports.mapPoints = asyncHandler(async (req, res) => {
  const filter = buildStaffFilter(req.user, req.query);
  const withCoords = { ...filter, "location.lat": { $ne: null }, "location.lng": { $ne: null } };
  const [rows, total] = await Promise.all([
    Complaint.find(withCoords)
      .sort({ createdAt: -1 })
      .limit(500)
      .select("category status severity location createdAt")
      .populate("ward", "name"),
    Complaint.countDocuments(filter),
  ]);
  const points = rows.map((c) => ({
    id: c._id,
    lat: c.location.lat,
    lng: c.location.lng,
    category: c.category,
    status: c.status,
    severity: c.severity,
    ward: c.ward?.name,
    address: c.location.address,
    createdAt: c.createdAt,
  }));
  res.json({ success: true, points, total, withoutLocation: Math.max(total - (await Complaint.countDocuments(withCoords)), 0) });
});

// ---- CSV export ----
// Cells starting with = + - @ can run as formulas in Excel/Sheets, so prefix them with a quote.
function csvCell(v) {
  let s = v === undefined || v === null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// GET /api/reports/export.csv?...same filters... (max 5000 rows)
exports.exportCsv = asyncHandler(async (req, res) => {
  const filter = buildStaffFilter(req.user, req.query);
  const rows = await Complaint.find(filter)
    .sort({ createdAt: -1 })
    .limit(5000)
    .populate("user", "name")
    .populate("ward", "name")
    .populate("assignedTo", "name");

  const header = ["ID", "Reported on", "Category", "Severity", "Status", "Ward", "Description", "Address", "Latitude", "Longitude", "Reported by", "Technician", "Resolved on", "Hours to resolve"];
  const lines = [header.map(csvCell).join(",")];
  for (const c of rows) {
    const hrs = c.resolvedAt ? Math.round(((c.resolvedAt - c.createdAt) / 3600000) * 10) / 10 : "";
    lines.push(
      [
        c._id, c.createdAt.toISOString(), c.category, c.severity, c.status, c.ward?.name, c.description,
        c.location?.address, c.location?.lat, c.location?.lng, c.user?.name, c.assignedTo?.name,
        c.resolvedAt ? c.resolvedAt.toISOString() : "", hrs,
      ].map(csvCell).join(",")
    );
  }

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="complaints-${dayKey(new Date())}.csv"`);
  res.send("\uFEFF" + lines.join("\r\n")); // BOM so Excel reads UTF-8 (Kannada/Hindi) correctly
});
