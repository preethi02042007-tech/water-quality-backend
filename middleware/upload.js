const multer = require("multer");
const AppError = require("../utils/AppError");

// Keep the file in memory (max 5 MB), then utils/uploadImage.js stores it
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) return cb(null, true);
    cb(new AppError("Only JPG, PNG or WEBP images are allowed", 400));
  },
});

// Form field name for the image is "photo"
exports.uploadPhoto = upload.single("photo");
