const jwt = require("jsonwebtoken");
const { User } = require("../models");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");

// 1. protect: user must be logged in (valid JWT in Authorization header)
exports.protect = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) throw new AppError("Please log in to continue", 401);

  const token = header.split(" ")[1];
  const decoded = jwt.verify(token, process.env.JWT_SECRET); // throws if invalid/expired

  const user = await User.findById(decoded.id).select("-password");
  if (!user || !user.isActive) throw new AppError("User no longer exists or is deactivated", 401);

  req.user = user;
  next();
});

// 2. authorize: user must have one of the allowed roles
//    usage: router.get("/", protect, authorize("officer", "admin"), handler)
exports.authorize =
  (...roles) =>
  (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return next(new AppError("You do not have permission to do this", 403));
    }
    next();
  };
