const { Complaint, User, Ward } = require("../models");
const { STATUSES, CATEGORIES } = require("../models/Complaint");
const service = require("../services/complaintService");
const { saveImage } = require("../utils/uploadImage");
const AppError = require("../utils/AppError");
const { buildStaffFilter } = require("../utils/query");
const asyncHandler = require("../utils/asyncHandler");

const SEVERITIES = ["Low", "Medium", "High", "Critical"];
const POPULATE = [
  { path: "user", select: "name phone" },
  { path: "ward", select: "name" },
  { path: "assignedTo", select: "name phone" },
];

// ---------- helpers ----------
// Only accept plain strings from the request (blocks object injection like status[$ne]=x)
const str = (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);
const num = (v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : undefined);
const idOf = (x) => String(x && x._id ? x._id : x);

function pagination(query) {
  const page = Math.max(parseInt(query.page) || 1, 1);
  const limit = Math.min(Math.max(parseInt(query.limit) || 20, 1), 100);
  return { page, limit, skip: (page - 1) * limit };
}

function oneOf(value, list, label) {
  if (value !== undefined && !list.includes(value)) throw new AppError(`Invalid ${label}`, 400);
  return value;
}

async function paginate(filter, query, sort = { createdAt: -1 }) {
  const { page, limit, skip } = pagination(query);
  const [complaints, total] = await Promise.all([
    Complaint.find(filter).sort(sort).skip(skip).limit(limit).populate(POPULATE),
    Complaint.countDocuments(filter),
  ]);
  return { success: true, total, page, pages: Math.ceil(total / limit), complaints };
}

// Who may see / act on a complaint. Returns 404 (not 403) so IDs can't be probed.
function assertCanAccess(user, c) {
  const ok =
    user.role === "admin" ||
    (user.role === "citizen" && idOf(c.user) === idOf(user._id)) ||
    (user.role === "technician" && c.assignedTo && idOf(c.assignedTo) === idOf(user._id)) ||
    (user.role === "officer" && user.ward && idOf(c.ward) === idOf(user.ward));
  if (!ok) throw new AppError("Complaint not found", 404);
}

async function loadComplaint(id) {
  const c = await Complaint.findById(id);
  if (!c) throw new AppError("Complaint not found", 404);
  return c;
}

const populated = (id) => Complaint.findById(id).populate(POPULATE);

// ---------- CITIZEN ----------
// POST /api/complaints   (multipart/form-data, optional file field "photo")
exports.create = asyncHandler(async (req, res) => {
  const wardId = str(req.body.ward) || (req.user.ward && String(req.user.ward));
  if (!wardId) throw new AppError("Ward is required", 400);
  if (!(await Ward.exists({ _id: wardId }))) throw new AppError("Ward not found", 404);

  // Citizens can choose Low/Medium/High; "Critical" is for officers to set
  const severity = oneOf(str(req.body.severity), ["Low", "Medium", "High"], "severity");

  const photoUrl = req.file ? await saveImage(req.file, req) : undefined;

  const complaint = await service.createComplaint(
    {
      category: str(req.body.category),
      description: str(req.body.description),
      severity,
      photoUrl,
      ward: wardId,
      location: { lat: num(req.body.lat), lng: num(req.body.lng), address: str(req.body.address) },
    },
    req.user._id
  );

  res.status(201).json({ success: true, complaint: await populated(complaint._id) });
});

// GET /api/complaints/my
exports.listMine = asyncHandler(async (req, res) => {
  const filter = { user: req.user._id };
  const status = oneOf(str(req.query.status), STATUSES, "status");
  if (status) filter.status = status;
  res.json(await paginate(filter, req.query));
});

// PUT /api/complaints/:id/reopen   body: { remark }  (the reason)
exports.reopen = asyncHandler(async (req, res) => {
  const c = await loadComplaint(req.params.id);
  assertCanAccess(req.user, c);

  const remark = str(req.body.remark);
  if (!remark) throw new AppError("Please tell us why the problem is not fixed", 400);
  if (c.status !== "Resolved") throw new AppError("Only resolved complaints can be reopened", 400);

  await service.changeStatus(c._id, "Reopened", req.user._id, { remark });
  res.json({ success: true, complaint: await populated(c._id) });
});

// ---------- OFFICER / ADMIN ----------
// GET /api/complaints?ward=&status=&severity=&category=&from=&to=&q=&sort=&page=&limit=
exports.listAll = asyncHandler(async (req, res) => {
  const filter = buildStaffFilter(req.user, req.query);
  const sort = str(req.query.sort) === "oldest" ? { createdAt: 1 } : { createdAt: -1 };
  res.json(await paginate(filter, req.query, sort));
});

// PUT /api/complaints/:id/assign   body: { technicianId, remark? }
exports.assign = asyncHandler(async (req, res) => {
  const c = await loadComplaint(req.params.id);
  assertCanAccess(req.user, c);

  const technicianId = str(req.body.technicianId);
  if (!technicianId) throw new AppError("technicianId is required", 400);
  const technician = await User.findOne({ _id: technicianId, role: "technician", isActive: true });
  if (!technician) throw new AppError("Technician not found", 404);

  await service.assignTechnician(c._id, technician, req.user._id, str(req.body.remark));
  res.json({ success: true, complaint: await populated(c._id) });
});

// PUT /api/complaints/:id/severity   body: { severity }
exports.setSeverity = asyncHandler(async (req, res) => {
  const c = await loadComplaint(req.params.id);
  assertCanAccess(req.user, c);
  c.severity = oneOf(str(req.body.severity), SEVERITIES, "severity") || c.severity;
  await c.save();
  res.json({ success: true, complaint: await populated(c._id) });
});

// ---------- TECHNICIAN ----------
// GET /api/complaints/assigned
// ?status=  one status;  ?active=1  only work still to do (Assigned + In Progress);
// ?sort=priority  Critical first, then High/Medium/Low, oldest first within each level
exports.listAssigned = asyncHandler(async (req, res) => {
  const filter = { assignedTo: req.user._id };
  const status = oneOf(str(req.query.status), STATUSES, "status");
  if (status) filter.status = status;
  else if (str(req.query.active) === "1") filter.status = { $in: ["Assigned", "In Progress"] };

  if (str(req.query.sort) !== "priority") return res.json(await paginate(filter, req.query));

  const { page, limit, skip } = pagination(req.query);
  const rank = {
    $switch: {
      branches: [
        { case: { $eq: ["$severity", "Critical"] }, then: 0 },
        { case: { $eq: ["$severity", "High"] }, then: 1 },
        { case: { $eq: ["$severity", "Medium"] }, then: 2 },
      ],
      default: 3,
    },
  };
  const [rows, total] = await Promise.all([
    Complaint.aggregate([
      { $match: filter },
      { $addFields: { _rank: rank } },
      { $sort: { _rank: 1, createdAt: 1, _id: 1 } },
      { $skip: skip },
      { $limit: limit },
      { $project: { _rank: 0 } },
    ]),
    Complaint.countDocuments(filter),
  ]);
  const complaints = await Complaint.populate(rows, POPULATE);
  res.json({ success: true, total, page, pages: Math.ceil(total / limit), complaints });
});

// GET /api/complaints/assigned/summary  -> workload counts for the technician's home screen
exports.assignedSummary = asyncHandler(async (req, res) => {
  const rows = await Complaint.aggregate([
    { $match: { assignedTo: req.user._id } },
    { $group: { _id: "$status", n: { $sum: 1 } } },
  ]);
  const by = Object.fromEntries(rows.map((r) => [r._id, r.n]));
  const assigned = by["Assigned"] || 0;
  const inProgress = by["In Progress"] || 0;
  res.json({
    success: true,
    assigned, // waiting to be started
    inProgress,
    todo: assigned + inProgress,
    resolved: by["Resolved"] || 0,
    reopened: by["Reopened"] || 0, // citizen says not fixed; waiting for the officer
  });
});

// ---------- SHARED ----------
// GET /api/complaints/:id  -> complaint + timeline
exports.getOne = asyncHandler(async (req, res) => {
  const c = await populated(req.params.id);
  if (!c) throw new AppError("Complaint not found", 404);
  assertCanAccess(req.user, c);
  const timeline = await service.getTimeline(c._id);
  res.json({ success: true, complaint: c, timeline });
});

// PUT /api/complaints/:id/status   (multipart; body: status, remark?, photo? = proof)
exports.updateStatus = asyncHandler(async (req, res) => {
  const c = await loadComplaint(req.params.id);
  assertCanAccess(req.user, c);

  const status = str(req.body.status);
  if (!STATUSES.includes(status)) throw new AppError("Invalid status", 400);
  if (["Submitted", "Assigned", "Reopened"].includes(status)) {
    throw new AppError('Use the assign or reopen endpoints for "Assigned" and "Reopened"', 400);
  }

  const isTech = req.user.role === "technician";
  if (isTech && !["In Progress", "Resolved"].includes(status)) {
    throw new AppError("Technicians can only set In Progress or Resolved", 403);
  }
  if (isTech && status === "Resolved" && !req.file) {
    throw new AppError("Please upload a photo as proof of the fix", 400);
  }

  const proofPhoto = req.file ? await saveImage(req.file, req) : undefined;
  await service.changeStatus(c._id, status, req.user._id, { remark: str(req.body.remark), proofPhoto });

  res.json({ success: true, complaint: await populated(c._id) });
});
