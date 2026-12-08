const { Ward, User } = require("../models");
const asyncHandler = require("../utils/asyncHandler");

// GET /api/wards  (public, for the register / report form dropdown)
exports.listWards = asyncHandler(async (req, res) => {
  const wards = await Ward.find().select("name").sort({ name: 1 });
  res.json({ success: true, wards });
});

// GET /api/users/technicians  (officer/admin, for the "assign" dropdown)
exports.listTechnicians = asyncHandler(async (req, res) => {
  const filter = { role: "technician", isActive: true };
  if (typeof req.query.ward === "string") filter.ward = req.query.ward;
  const technicians = await User.find(filter).select("name phone ward").sort({ name: 1 }).populate("ward", "name");
  res.json({ success: true, technicians });
});
