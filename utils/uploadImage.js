const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const AppError = require("./AppError");

const EXT = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };
const UPLOAD_DIR = path.join(process.cwd(), "uploads");

// Check the real file bytes, not just the claimed mime type
function looksLikeImage(buf, mime) {
  if (mime === "image/jpeg") return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === "image/png") return buf.length > 4 && buf.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (mime === "image/webp")
    return buf.length > 12 && buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP";
  return false;
}

function cloudinaryEnabled() {
  return !!(process.env.CLOUDINARY_URL || (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY));
}

/**
 * Saves an uploaded image (multer memory file) and returns its public URL.
 * Uses Cloudinary if configured, otherwise the local ./uploads folder.
 */
async function saveImage(file, req) {
  if (!EXT[file.mimetype] || !looksLikeImage(file.buffer, file.mimetype)) {
    throw new AppError("Only real JPG, PNG or WEBP images are allowed", 400);
  }

  if (cloudinaryEnabled()) {
    const cloudinary = require("cloudinary").v2;
    if (!process.env.CLOUDINARY_URL) {
      cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET,
      });
    }
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder: "water-quality", resource_type: "image" },
        (err, result) => (err ? reject(err) : resolve(result.secure_url))
      );
      stream.end(file.buffer);
    });
  }

  // Local fallback
  await fs.promises.mkdir(UPLOAD_DIR, { recursive: true });
  const name = crypto.randomBytes(16).toString("hex") + EXT[file.mimetype]; // never trust the original name
  await fs.promises.writeFile(path.join(UPLOAD_DIR, name), file.buffer);
  const base = process.env.BASE_URL || `${req.protocol}://${req.get("host")}`;
  return `${base}/uploads/${name}`;
}

module.exports = { saveImage, UPLOAD_DIR };
