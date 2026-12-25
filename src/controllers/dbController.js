const { prisma } = require('../config/db');

// @desc    Database health, latency & row counts across all enterprise tables
// @route   GET /api/superadmin/db/health
exports.getDbHealth = async (req, res, next) => {
  try {
    const start = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    const latencyMs = Date.now() - start;

    const [stores, admins, categories, menuItems, tables, orders, orderItems] = await Promise.all([
      prisma.store.count(),
      prisma.admin.count(),
      prisma.category.count(),
      prisma.menuItem.count(),
      prisma.table.count(),
      prisma.order.count(),
      prisma.orderItem.count(),
    ]);

    res.status(200).json({
      success: true,
      data: {
        status: 'connected',
        provider: 'postgresql (Neon)',
        latencyMs,
        counts: {
          stores,
          admins,
          categories,
          menuItems,
          tables,
          orders,
          orderItems,
        },
        checkedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Enterprise-wide DB metrics & per-store health analytics
// @route   GET /api/superadmin/db/overview
exports.getDbOverview = async (req, res, next) => {
  try {
    const [stores, orders, tables, menuItems, admins] = await Promise.all([
      prisma.store.findMany({
        include: {
          _count: { select: { admins: true, menuItems: true, tables: true, orders: true } },
          orders: { select: { totalAmount: true, paymentStatus: true, status: true } },
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.order.findMany({
        select: {
          id: true,
          totalAmount: true,
          status: true,
          paymentStatus: true,
          paymentMethod: true,
          createdAt: true,
        },
      }),
      prisma.table.findMany({
        select: { id: true, tableNo: true, status: true, capacity: true },
      }),
      prisma.menuItem.findMany({
        select: { id: true, inStock: true, isVeg: true, isBestseller: true },
      }),
      prisma.admin.groupBy({
        by: ['role'],
        _count: { role: true },
      }),
    ]);

    const paidOrders = orders.filter((o) => o.paymentStatus === 'paid');
    const totalRevenueAllTime = paidOrders.reduce((sum, o) => sum + o.totalAmount, 0);

    const statusBreakdown = orders.reduce((acc, o) => {
      acc[o.status] = (acc[o.status] || 0) + 1;
      return acc;
    }, {});

    const perStoreMetrics = stores.map((s) => {
      const storeRevenue = s.orders
        .filter((o) => o.paymentStatus === 'paid')
        .reduce((sum, o) => sum + o.totalAmount, 0);
      const activeOrders = s.orders.filter(
        (o) => !['completed', 'cancelled'].includes(o.status)
      ).length;

      return {
        id: s.id,
        name: s.name,
        slug: s.slug,
        isActive: s.isActive,
        plan: s.plan,
        ownersCount: s._count.admins,
        menuItemsCount: s._count.menuItems,
        tablesCount: s._count.tables,
        ordersCount: s._count.orders,
        activeOrders,
        revenue: Math.round(storeRevenue * 100) / 100,
      };
    });

    res.status(200).json({
      success: true,
      data: {
        enterpriseSummary: {
          totalStores: stores.length,
          activeStores: stores.filter((s) => s.isActive).length,
          suspendedStores: stores.filter((s) => !s.isActive).length,
        },
        perStoreMetrics,
        accountsByRole: admins.reduce((acc, r) => {
          acc[r.role] = r._count.role;
          return acc;
        }, {}),
        menuSummary: {
          total: menuItems.length,
          inStock: menuItems.filter((i) => i.inStock).length,
          outOfStock: menuItems.filter((i) => !i.inStock).length,
          veg: menuItems.filter((i) => i.isVeg).length,
          bestsellers: menuItems.filter((i) => i.isBestseller).length,
        },
        tableSummary: {
          total: tables.length,
          available: tables.filter((t) => t.status === 'available').length,
          occupied: tables.filter((t) => t.status !== 'available').length,
        },
        orderSummary: {
          total: orders.length,
          paidCount: paidOrders.length,
          pendingPaymentCount: orders.filter((o) => o.paymentStatus !== 'paid' && o.status !== 'cancelled').length,
          totalRevenueAllTime: Math.round(totalRevenueAllTime * 100) / 100,
          byStatus: statusBreakdown,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Export full JSON snapshot of all database tables (passwords excluded)
// @route   GET /api/superadmin/db/dump
exports.dumpDatabase = async (req, res, next) => {
  try {
    const [stores, admins, categories, menuItems, tables, orders] = await Promise.all([
      prisma.store.findMany({ orderBy: { createdAt: 'asc' } }),
      prisma.admin.findMany({
        select: { id: true, name: true, email: true, role: true, storeId: true, createdAt: true, updatedAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.category.findMany({ orderBy: { order: 'asc' } }),
      prisma.menuItem.findMany({ orderBy: { createdAt: 'asc' } }),
      prisma.table.findMany({ orderBy: { tableNo: 'asc' } }),
      prisma.order.findMany({ include: { items: true }, orderBy: { createdAt: 'desc' } }),
    ]);

    res.status(200).json({
      success: true,
      exportedAt: new Date().toISOString(),
      data: { stores, admins, categories, menuItems, tables, orders },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Seed default store & attach orphaned records
// @route   POST /api/superadmin/db/seed-defaults
exports.seedDefaults = async (req, res, next) => {
  try {
    let defaultStore = await prisma.store.findFirst({ where: { isDefault: true } });
    if (!defaultStore) {
      defaultStore = await prisma.store.upsert({
        where: { slug: 'default' },
        update: { isDefault: true },
        create: {
          name: 'DigiMenu Flagship Cafe',
          slug: 'default',
          isDefault: true,
          isActive: true,
          plan: 'enterprise',
        },
      });
    }

    await Promise.all([
      prisma.admin.updateMany({ where: { storeId: null, role: { not: 'superadmin' } }, data: { storeId: defaultStore.id } }),
      prisma.category.updateMany({ where: { storeId: null }, data: { storeId: defaultStore.id } }),
      prisma.menuItem.updateMany({ where: { storeId: null }, data: { storeId: defaultStore.id } }),
      prisma.table.updateMany({ where: { storeId: null }, data: { storeId: defaultStore.id } }),
      prisma.order.updateMany({ where: { storeId: null }, data: { storeId: defaultStore.id } }),
    ]);

    res.status(200).json({
      success: true,
      message: 'Default store verified & orphaned records linked',
      data: { defaultStoreId: defaultStore.id },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Developer maintenance: clear orders & reset all tables to available
// @route   POST /api/superadmin/db/reset-orders
exports.resetOrders = async (req, res, next) => {
  try {
    const { confirm, storeId } = req.body || {};
    if (confirm !== 'RESET_ALL_ORDERS') {
      return res.status(400).json({
        success: false,
        message: 'Confirmation required: pass { "confirm": "RESET_ALL_ORDERS" } in request body',
      });
    }

    const where = storeId ? { storeId } : {};
    const deletedOrders = await prisma.order.deleteMany({ where });
    const resetTables = await prisma.table.updateMany({
      where,
      data: { status: 'available' },
    });

    res.status(200).json({
      success: true,
      message: storeId ? `Orders cleared for store ${storeId}` : 'All orders cleared and tables reset to available',
      data: {
        deletedOrdersCount: deletedOrders.count,
        resetTablesCount: resetTables.count,
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Developer-only read-only SQL SELECT inspection
// @route   POST /api/superadmin/db/query
exports.runReadOnlyQuery = async (req, res, next) => {
  try {
    const { sql } = req.body || {};
    if (!sql || typeof sql !== 'string') {
      return res.status(400).json({ success: false, message: 'Provide a SQL SELECT string in { sql }' });
    }

    const trimmed = sql.trim().replace(/;+\s*$/, '');
    if (!/^select\s+/i.test(trimmed)) {
      return res.status(400).json({
        success: false,
        message: 'Only single read-only SELECT statements are permitted',
      });
    }

    if (/;|\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|execute)\b/i.test(trimmed)) {
      return res.status(403).json({
        success: false,
        message: 'Mutating or multi-statement SQL is blocked',
      });
    }

    const rows = await prisma.$queryRawUnsafe(trimmed);
    const serialized = JSON.parse(
      JSON.stringify(rows, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
    );

    res.status(200).json({
      success: true,
      count: Array.isArray(serialized) ? serialized.length : 0,
      data: serialized,
    });
  } catch (error) {
    next(error);
  }
};
