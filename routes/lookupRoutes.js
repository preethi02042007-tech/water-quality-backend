const express = require("express");
const { listWards, listTechnicians } = require("../controllers/lookupController");
const { protect, authorize } = require("../middleware/auth");

const router = express.Router();
router.get("/wards", listWards);
router.get("/users/technicians", protect, authorize("officer", "admin"), listTechnicians);
module.exports = router;
