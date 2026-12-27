import storage from '../config/storage.js';
import authenticateUser from '../middleware/authMiddleware.js';

import { createUploadRouter } from './createUploadRouter.js';

export default createUploadRouter(storage, authenticateUser);
