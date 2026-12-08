const mongoose = require("mongoose");
const { User, Ward } = require("../models");
const { str, oneOf, escapeRegex } = require("../utils/query");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");

const ROLES = ["citizen", "officer", "technician", "admin"];

// GET /api/admin/users?role=&q=&page=&limit=
exports.listUsers = asyncHandler(async (req, res) => {
  const filter = {};
  const role = oneOf(str(req.query.role), ROLES, "role");
  if (role) filter.role = role;
  const q = str(req.query.q);
  if (q) {
    const rx = new RegExp(escapeRegex(q.slice(0, 40)), "i");
    filter.$or = [{ name: rx }, { phone: rx }];
  }
  const page = Math.max(parseInt(req.query.page) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);

  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate("ward", "name"),
    User.countDocuments(filter),
  ]);
  res.json({ success: true, total, page, pages: Math.ceil(total / limit), users });
});

// PATCH /api/admin/users/:id   body: { isActive?, ward?, name? }
exports.updateUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new AppError("User not found", 404);

  if (typeof req.body.isActive === "boolean") {
    if (!req.body.isActive && String(user._id) === String(req.user._id)) {
      throw new AppError("You cannot deactivate your own account", 400);
    }
    user.isActive = req.body.isActive;
  }
  if (str(req.body.ward)) {
    if (!(await Ward.exists({ _id: str(req.body.ward) }))) throw new AppError("Ward not found", 404);
    user.ward = str(req.body.ward);
  }
  if (str(req.body.name)) user.name = str(req.body.name);

  await user.save();
  res.json({ success: true, user: await User.findById(user._id).populate("ward", "name") });
});

// GET /api/admin/wards  (with officer in charge)
exports.listWards = asyncHandler(async (req, res) => {
  const wards = await Ward.find().sort({ name: 1 }).populate("officerInCharge", "name phone");
  res.json({ success: true, wards });
});

// POST /api/admin/wards   body: { name }
exports.createWard = asyncHandler(async (req, res) => {
  const name = str(req.body.name);
  if (!name) throw new AppError("Ward name is required", 400);
  const ward = await Ward.create({ name });
  res.status(201).json({ success: true, ward });
});

// PUT /api/admin/wards/:id   body: { name?, officerInCharge? }
// Setting an officer in charge also moves that officer into this ward,
// because an officer's access is scoped by their own ward.
exports.updateWard = asyncHandler(async (req, res) => {
  const ward = await Ward.findById(req.params.id);
  if (!ward) throw new AppError("Ward not found", 404);

  if (str(req.body.name)) ward.name = str(req.body.name);

  const officerId = str(req.body.officerInCharge);
  if (officerId) {
    if (!mongoose.isValidObjectId(officerId)) throw new AppError("Invalid officer", 400);
    const officer = await User.findOne({ _id: officerId, role: "officer", isActive: true });
    if (!officer) throw new AppError("Officer not found", 404);
    ward.officerInCharge = officer._id;
    officer.ward = ward._id;
    await officer.save();
  }
  await ward.save();
  res.json({ success: true, ward: await Ward.findById(ward._id).populate("officerInCharge", "name phone") });
});
