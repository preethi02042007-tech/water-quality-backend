const express = require("express");
const rateLimit = require("express-rate-limit");
const { register, login, getMe, createStaff } = require("../controllers/authController");
const { protect, authorize } = require("../middleware/auth");

const router = express.Router();

// Slow down brute-force attempts on login/register
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { success: false, message: "Too many attempts. Try again in 15 minutes" },
});

router.post("/register", authLimiter, register);
router.post("/login", authLimiter, login);
router.get("/me", protect, getMe);
router.post("/staff", protect, authorize("admin"), createStaff);

module.exports = router;
