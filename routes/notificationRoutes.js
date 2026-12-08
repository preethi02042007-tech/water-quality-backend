const express = require("express");
const n = require("../controllers/notificationController");
const { protect } = require("../middleware/auth");

const router = express.Router();
router.use(protect); // any logged-in role; every query is limited to the caller's own notifications

router.get("/", n.list);
router.get("/unread-count", n.unreadCount);
router.put("/read-all", n.readAll);
router.get("/preferences", n.getPreferences);
router.put("/preferences", n.setPreferences);
router.put("/:id/read", n.markRead);

module.exports = router;
