const express = require('express');
const router = express.Router();
const {
  getSystemServices,
  toggleStoreActive,
  bulkStockUpdate,
  resetTables,
  forceUpdateOrder,
  deleteOrder,
} = require('../controllers/controlController');
const { protectSuperAdmin } = require('../middlewares/superAdminAuth');

router.use(protectSuperAdmin);

router.get('/services', getSystemServices);
router.patch('/stores/:id/toggle', toggleStoreActive);
router.patch('/menu/bulk-stock', bulkStockUpdate);
router.patch('/tables/reset', resetTables);
router.patch('/orders/:id', forceUpdateOrder);
router.delete('/orders/:id', deleteOrder);

module.exports = router;
