const express = require('express');
const router = express.Router();
const {
  getDbHealth,
  getDbOverview,
  getEnterpriseFinancials,
  dumpDatabase,
  seedDefaults,
  resetOrders,
  runReadOnlyQuery,
} = require('../controllers/dbController');
const { protectSuperAdmin } = require('../middlewares/superAdminAuth');

router.use(protectSuperAdmin);

router.get('/health', getDbHealth);
router.get('/overview', getDbOverview);
router.get('/financials', getEnterpriseFinancials);
router.get('/dump', dumpDatabase);
router.post('/seed-defaults', seedDefaults);
router.post('/reset-orders', resetOrders);
router.post('/query', runReadOnlyQuery);

module.exports = router;
