const express = require("express");
const rateLimit = require("express-rate-limit");
const c = require("../controllers/complaintController");
const { protect, authorize } = require("../middleware/auth");
const { uploadPhoto } = require("../middleware/upload");

const router = express.Router();

// Stop spam: max 10 new complaints per hour per citizen
const createLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => String(req.user._id),
  message: { success: false, message: "Too many complaints submitted. Try again later" },
});

router.use(protect); // everything below needs login

router.post("/", authorize("citizen"), createLimiter, uploadPhoto, c.create);
router.get("/my", authorize("citizen"), c.listMine);
router.get("/assigned/summary", authorize("technician"), c.assignedSummary);
router.get("/assigned", authorize("technician"), c.listAssigned);
router.get("/", authorize("officer", "admin"), c.listAll);

router.get("/:id", c.getOne); // access rules checked inside
router.put("/:id/assign", authorize("officer", "admin"), c.assign);
router.put("/:id/severity", authorize("officer", "admin"), c.setSeverity);
router.put("/:id/status", authorize("officer", "admin", "technician"), uploadPhoto, c.updateStatus);
router.put("/:id/reopen", authorize("citizen"), c.reopen);

module.exports = router;
