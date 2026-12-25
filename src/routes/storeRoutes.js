const express = require('express');
const router = express.Router();
const {
  getStores,
  getStore,
  createStore,
  updateStore,
  deleteStore,
} = require('../controllers/storeController');
const { protectSuperAdmin } = require('../middlewares/superAdminAuth');

router.use(protectSuperAdmin);

router.route('/')
  .get(getStores)
  .post(createStore);

router.route('/:id')
  .get(getStore)
  .put(updateStore)
  .delete(deleteStore);

module.exports = router;
