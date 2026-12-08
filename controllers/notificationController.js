const { Notification, User } = require("../models");
const { SMS_STATUSES } = require("../models/Notification");
const { retrySms } = require("../services/notificationService");
const { providerInfo } = require("../utils/sms");
const { str, oneOf } = require("../utils/query");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");

const paging = (q, def = 20, max = 50) => {
  const page = Math.max(parseInt(q.page) || 1, 1);
  const limit = Math.min(Math.max(parseInt(q.limit) || def, 1), max);
  return { page, limit, skip: (page - 1) * limit };
};

// ---------------- every logged-in user: their own notifications ----------------

// GET /api/notifications?unread=1&page=&limit=
exports.list = asyncHandler(async (req, res) => {
  const filter = { user: req.user._id };
  if (str(req.query.unread) === "1") filter.readAt = null;
  const { page, limit, skip } = paging(req.query);
  const [notifications, total, unread] = await Promise.all([
    Notification.find(filter).select("-sms").sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).populate("complaint", "category status"),
    Notification.countDocuments(filter),
    Notification.countDocuments({ user: req.user._id, readAt: null }),
  ]);
  res.json({ success: true, notifications, total, unread, page, pages: Math.ceil(total / limit) });
});

// GET /api/notifications/unread-count  (cheap, polled by the bell icon)
exports.unreadCount = asyncHandler(async (req, res) => {
  res.json({ success: true, count: await Notification.countDocuments({ user: req.user._id, readAt: null }) });
});

// PUT /api/notifications/read-all
exports.readAll = asyncHandler(async (req, res) => {
  const r = await Notification.updateMany({ user: req.user._id, readAt: null }, { readAt: new Date() });
  res.json({ success: true, updated: r.modifiedCount });
});

// PUT /api/notifications/:id/read  (only your own; someone else's looks like "not found")
exports.markRead = asyncHandler(async (req, res) => {
  const n = await Notification.findOne({ _id: req.params.id, user: req.user._id }).select("-sms");
  if (!n) throw new AppError("Notification not found", 404);
  if (!n.readAt) {
    n.readAt = new Date();
    await n.save();
  }
  res.json({ success: true, notification: n });
});

// GET/PUT /api/notifications/preferences   { smsEnabled: boolean }
exports.getPreferences = asyncHandler(async (req, res) => {
  const u = await User.findById(req.user._id).select("smsEnabled phone");
  res.json({ success: true, smsEnabled: u.smsEnabled !== false, phone: u.phone });
});
exports.setPreferences = asyncHandler(async (req, res) => {
  if (typeof req.body.smsEnabled !== "boolean") throw new AppError("smsEnabled must be true or false", 400);
  await User.updateOne({ _id: req.user._id }, { smsEnabled: req.body.smsEnabled });
  res.json({ success: true, smsEnabled: req.body.smsEnabled });
});

// ---------------- admin: SMS delivery log ----------------

// GET /api/admin/notifications?status=&type=&page=&limit=
exports.adminList = asyncHandler(async (req, res) => {
  const filter = { "sms.status": { $ne: "none" } };
  const status = oneOf(str(req.query.status), SMS_STATUSES.filter((s) => s !== "none"), "status");
  if (status) filter["sms.status"] = status;
  if (str(req.query.type)) filter.type = str(req.query.type);
  const { page, limit, skip } = paging(req.query, 20, 100);

  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [rows, total, grouped] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).populate("user", "name phone role"),
    Notification.countDocuments(filter),
    Notification.aggregate([{ $match: { "sms.status": { $ne: "none" }, createdAt: { $gte: since } } }, { $group: { _id: "$sms.status", n: { $sum: 1 } } }]),
  ]);
  const counts = Object.fromEntries(SMS_STATUSES.filter((s) => s !== "none").map((s) => [s, 0]));
  grouped.forEach((g) => (counts[g._id] = g.n));
  res.json({ success: true, notifications: rows, total, page, pages: Math.ceil(total / limit), counts, countsDays: 7, provider: providerInfo() });
});

// POST /api/admin/notifications/:id/retry
exports.adminRetry = asyncHandler(async (req, res) => {
  const r = await retrySms(req.params.id);
  if (r.error) throw new AppError(r.error, r.status);
  await r.notification.populate("user", "name phone role");
  res.json({ success: true, notification: r.notification });
});
