const { User, Ward } = require("../models");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const { signToken } = require("../utils/token");

const sendAuth = (res, user, status = 200) => {
  const token = signToken(user);
  res.status(status).json({
    success: true,
    token,
    user: { id: user._id, name: user.name, phone: user.phone, role: user.role, ward: user.ward },
  });
};

// POST /api/auth/register  (public, always creates a CITIZEN)
exports.register = asyncHandler(async (req, res) => {
  const { name, phone, password, ward } = req.body;
  if (!name || !phone || !password) throw new AppError("Name, phone and password are required");

  if (ward && !(await Ward.exists({ _id: ward }))) throw new AppError("Ward not found", 404);

  // role is NOT read from the body, so nobody can self-register as admin
  const user = await User.create({ name, phone, password, ward, role: "citizen" });
  sendAuth(res, user, 201);
});

// POST /api/auth/login
exports.login = asyncHandler(async (req, res) => {
  const { phone, password } = req.body;
  if (!phone || !password) throw new AppError("Phone and password are required");

  const user = await User.findOne({ phone }).select("+password");
  // same message for both cases so attackers can't tell which was wrong
  if (!user || !user.password || !(await user.comparePassword(password))) {
    throw new AppError("Invalid phone or password", 401);
  }
  if (!user.isActive) throw new AppError("Account is deactivated", 403);

  sendAuth(res, user);
});

// GET /api/auth/me  (logged-in users)
exports.getMe = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select("-password").populate("ward", "name");
  res.json({ success: true, user });
});

// POST /api/auth/staff  (admin only: create officer / technician / admin)
exports.createStaff = asyncHandler(async (req, res) => {
  const { name, phone, password, role, ward } = req.body;
  if (!["officer", "technician", "admin"].includes(role)) {
    throw new AppError("Role must be officer, technician or admin");
  }
  if (!name || !phone || !password) throw new AppError("Name, phone and password are required");
  if (role === "officer" && !ward) throw new AppError("An officer must be assigned to a ward");

  const user = await User.create({ name, phone, password, role, ward });
  res.status(201).json({
    success: true,
    user: { id: user._id, name: user.name, phone: user.phone, role: user.role, ward: user.ward },
  });
});
