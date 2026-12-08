const express = require("express");
const { summary, mapPoints, exportCsv } = require("../controllers/reportController");
const { protect, authorize } = require("../middleware/auth");

const router = express.Router();
router.use(protect, authorize("officer", "admin"));

router.get("/summary", summary);
router.get("/map", mapPoints);
router.get("/export.csv", exportCsv);

module.exports = router;
