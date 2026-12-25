const { prisma } = require('../config/db');

// @desc    Check overall enterprise health across DB, Backend API, Frontend, and Stores
// @route   GET /api/superadmin/controls/services
exports.getSystemServices = async (req, res) => {
  const backendUrl = process.env.BACKEND_URL || 'http://localhost:5000';
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

  const probe = async (url) => {
    const start = Date.now();
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      const r = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      return { online: r.ok, statusCode: r.status, latencyMs: Date.now() - start };
    } catch (err) {
      return { online: false, error: err.message, latencyMs: Date.now() - start };
    }
  };

  let dbStatus = { online: false };
  let enterpriseHealth = null;
  const dbStart = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    const [totalStores, activeStores, totalOwners, activeOrders] = await Promise.all([
      prisma.store.count(),
      prisma.store.count({ where: { isActive: true } }),
      prisma.admin.count({ where: { role: { not: 'superadmin' } } }),
      prisma.order.count({ where: { status: { notIn: ['completed', 'cancelled'] } } }),
    ]);
    dbStatus = { online: true, latencyMs: Date.now() - dbStart };
    enterpriseHealth = {
      totalStores,
      activeStores,
      suspendedStores: totalStores - activeStores,
      totalOwners,
      activeOrders,
    };
  } catch (err) {
    dbStatus = { online: false, error: err.message, latencyMs: Date.now() - dbStart };
  }

  const [backend, frontend] = await Promise.all([
    probe(`${backendUrl}/health`),
    probe(frontendUrl),
  ]);

  res.status(200).json({
    success: true,
    data: {
      superadmin: { online: true, port: Number(process.env.PORT || 5001) },
      database: dbStatus,
      backend: { url: backendUrl, ...backend },
      frontend: { url: frontendUrl, ...frontend },
      enterpriseHealth,
    },
  });
};

// @desc    Suspend or reactivate an enterprise store
// @route   PATCH /api/superadmin/controls/stores/:id/toggle
exports.toggleStoreActive = async (req, res, next) => {
  try {
    const existing = await prisma.store.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Store not found' });
    }

    const nextActive = req.body?.isActive !== undefined ? Boolean(req.body.isActive) : !existing.isActive;
    const updated = await prisma.store.update({
      where: { id: req.params.id },
      data: { isActive: nextActive },
    });

    res.status(200).json({
      success: true,
      message: `Store "${updated.name}" is now ${updated.isActive ? 'ACTIVE' : 'SUSPENDED'}`,
      data: updated,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Bulk update stock status across a store or the entire enterprise
// @route   PATCH /api/superadmin/controls/menu/bulk-stock
exports.bulkStockUpdate = async (req, res, next) => {
  try {
    const { inStock, itemIds, categoryId, storeId } = req.body;
    if (typeof inStock !== 'boolean') {
      return res.status(400).json({ success: false, message: 'Boolean inStock is required' });
    }

    const where = {};
    if (storeId) where.storeId = storeId;
    if (Array.isArray(itemIds) && itemIds.length > 0) {
      where.id = { in: itemIds };
    } else if (categoryId) {
      where.categoryId = categoryId;
    }

    const result = await prisma.menuItem.updateMany({
      where,
      data: { inStock },
    });

    res.status(200).json({
      success: true,
      message: `Updated stock status to ${inStock} for ${result.count} menu item(s)`,
      data: { updatedCount: result.count, inStock },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Reset all tables (or specific store/table) back to 'available'
// @route   PATCH /api/superadmin/controls/tables/reset
exports.resetTables = async (req, res, next) => {
  try {
    const { tableId, storeId } = req.body || {};
    const where = {};
    if (tableId) where.id = tableId;
    if (storeId) where.storeId = storeId;

    const result = await prisma.table.updateMany({
      where,
      data: { status: 'available' },
    });

    res.status(200).json({
      success: true,
      message: `Reset ${result.count} table(s) to available`,
      data: { updatedCount: result.count },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Force-update any order's status or payment state
// @route   PATCH /api/superadmin/controls/orders/:id
exports.forceUpdateOrder = async (req, res, next) => {
  try {
    const { status, paymentStatus, paymentMethod } = req.body;
    const validStatuses = ['received', 'preparing', 'ready', 'served', 'completed', 'cancelled'];
    const validPayStatuses = ['pending', 'paid', 'failed'];
    const validPayMethods = ['unpaid', 'cash', 'upi', 'card'];

    const data = {};
    if (status !== undefined) {
      if (!validStatuses.includes(status)) {
        return res.status(400).json({ success: false, message: `Invalid status. Allowed: ${validStatuses.join(', ')}` });
      }
      data.status = status;
    }
    if (paymentStatus !== undefined) {
      if (!validPayStatuses.includes(paymentStatus)) {
        return res.status(400).json({ success: false, message: `Invalid paymentStatus. Allowed: ${validPayStatuses.join(', ')}` });
      }
      data.paymentStatus = paymentStatus;
    }
    if (paymentMethod !== undefined) {
      if (!validPayMethods.includes(paymentMethod)) {
        return res.status(400).json({ success: false, message: `Invalid paymentMethod. Allowed: ${validPayMethods.join(', ')}` });
      }
      data.paymentMethod = paymentMethod;
    }

    const updated = await prisma.order.update({
      where: { id: req.params.id },
      data,
      include: { table: true, items: true },
    });

    res.status(200).json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete any order permanently
// @route   DELETE /api/superadmin/controls/orders/:id
exports.deleteOrder = async (req, res, next) => {
  try {
    await prisma.order.delete({ where: { id: req.params.id } });
    res.status(200).json({ success: true, message: 'Order deleted permanently' });
  } catch (error) {
    next(error);
  }
};
