import express from 'express';
import multer from 'multer';

export function createUploadRouter(storage, authenticateUser) {
  const router = express.Router();
  const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

  router.post('/', authenticateUser, upload.single('image'), (req, res) => {
    // CloudinaryStorage has already uploaded the file.
    if (!req.file) return res.status(400).json({ error: 'Image required' });
    res.json({
      success: true,
      imageUrl: req.file.path,
      publicId: req.file.filename,
      userId: req.user.id
    });
  });
  return router;
}
