const express = require("express");
const a = require("../controllers/adminController");
const n = require("../controllers/notificationController");
const { protect, authorize } = require("../middleware/auth");

const router = express.Router();
router.use(protect, authorize("admin"));

router.get("/users", a.listUsers);
router.patch("/users/:id", a.updateUser);
router.get("/wards", a.listWards);
router.post("/wards", a.createWard);
router.put("/wards/:id", a.updateWard);
router.get("/notifications", n.adminList);
router.post("/notifications/:id/retry", n.adminRetry);

module.exports = router;
