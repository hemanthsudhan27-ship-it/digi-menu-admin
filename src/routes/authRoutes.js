const express = require('express');
const router = express.Router();
const { setupSuperAdmin, loginSuperAdmin, getMe } = require('../controllers/authController');
const { protectSuperAdmin } = require('../middlewares/superAdminAuth');

router.post('/setup', setupSuperAdmin);
router.post('/login', loginSuperAdmin);
router.get('/me', protectSuperAdmin, getMe);

module.exports = router;
