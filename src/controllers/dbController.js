const { prisma } = require('../config/db');
const { getPeriodRange, buildFinancialReport } = require('../utils/financialReportBuilder');

const REQUIRED_TABLES = [
  'stores',
  'admins',
  'categories',
  'menu_items',
  'tables',
  'orders',
  'order_items',
];

function extractPgShortVersion(versionStr) {
  const match = String(versionStr || '').match(/PostgreSQL\s+([^\s]+)/i);
  return match ? `PostgreSQL ${match[1]}` : 'PostgreSQL';
}

// @desc    Real PostgreSQL diagnostics, write probe, table stats & domain integrity checkup
// @route   GET /api/superadmin/db/health
exports.getDbHealth = async (req, res, next) => {
  const checkupStart = Date.now();
  try {
    // 1. Cold/initial ping + warm steady-state round-trip ping
    const initStart = Date.now();
    await prisma.$queryRawUnsafe('SELECT 1');
    const initialPingMs = Date.now() - initStart;

    const warmStart = Date.now();
    await prisma.$queryRawUnsafe('SELECT 1');
    const warmPingMs = Date.now() - warmStart;

    // 2. Live PostgreSQL server telemetry, connection pool & table stats
    const [
      serverRows,
      maxConnRows,
      activityRows,
      tableStatRows,
      schemaTableRows,
      countsResult,
    ] = await Promise.all([
      prisma.$queryRawUnsafe(`
        SELECT
          current_database() AS database_name,
          current_user AS db_user,
          version() AS pg_version,
          pg_database_size(current_database())::bigint AS size_bytes,
          pg_size_pretty(pg_database_size(current_database())) AS size_pretty,
          pg_postmaster_start_time() AS started_at
      `),
      prisma.$queryRawUnsafe(
        `SELECT setting::int AS max_conn FROM pg_settings WHERE name = 'max_connections'`
      ),
      prisma.$queryRawUnsafe(`
        SELECT
          COALESCE(state, 'background') AS state,
          wait_event_type,
          COUNT(*)::int AS count
        FROM pg_stat_activity
        WHERE datname = current_database()
        GROUP BY state, wait_event_type
      `),
      prisma.$queryRawUnsafe(`
        SELECT
          s.relname AS table_name,
          s.n_live_tup::bigint AS live_rows,
          s.n_dead_tup::bigint AS dead_tuples,
          pg_total_relation_size(s.relid)::bigint AS total_bytes,
          pg_size_pretty(pg_total_relation_size(s.relid)) AS total_pretty,
          pg_indexes_size(s.relid)::bigint AS index_bytes,
          pg_size_pretty(pg_indexes_size(s.relid)) AS index_pretty,
          s.last_vacuum,
          s.last_autovacuum,
          s.last_analyze,
          s.last_autoanalyze
        FROM pg_stat_user_tables s
        WHERE s.schemaname = 'public'
        ORDER BY pg_total_relation_size(s.relid) DESC, s.relname ASC
      `),
      prisma.$queryRawUnsafe(`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      `),
      Promise.all([
        prisma.store.count(),
        prisma.admin.count(),
        prisma.category.count(),
        prisma.menuItem.count(),
        prisma.table.count(),
        prisma.order.count(),
        prisma.orderItem.count(),
      ]),
    ]);

    const [stores, admins, categories, menuItems, tables, orders, orderItems] = countsResult;

    // 3. Live transactional write + readback + rollback probe (zero persistent mutation)
    let writeProbe;
    const writeStart = Date.now();
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          'CREATE TEMP TABLE _sa_health_probe (id INT, note TEXT) ON COMMIT DROP'
        );
        await tx.$executeRawUnsafe("INSERT INTO _sa_health_probe VALUES (1, 'ok')");
        const rows = await tx.$queryRawUnsafe(
          'SELECT id, note FROM _sa_health_probe WHERE id = 1'
        );
        if (!Array.isArray(rows) || rows.length !== 1 || rows[0].note !== 'ok') {
          throw new Error('Readback verification failed in write probe');
        }
        throw new Error('ROLLBACK_PROBE_OK');
      });
    } catch (probeErr) {
      if (probeErr.message === 'ROLLBACK_PROBE_OK') {
        writeProbe = {
          ok: true,
          durationMs: Date.now() - writeStart,
          detail: 'Temp write, readback & clean rollback verified',
        };
      } else {
        writeProbe = {
          ok: false,
          durationMs: Date.now() - writeStart,
          detail: probeErr.message || 'Write probe failed',
        };
      }
    }

    // 4. Domain data integrity queries
    const [
      flagshipActiveCount,
      orphanNonSuperAdmins,
      orphanCategories,
      orphanMenuItems,
      orphanTables,
      orphanOrders,
      activeStoresWithoutOwner,
      staleOccupiedTables,
      unlinkedOrderItems,
    ] = await Promise.all([
      prisma.store.count({ where: { isDefault: true, isActive: true } }),
      prisma.admin.count({ where: { role: { not: 'superadmin' }, storeId: null } }),
      prisma.category.count({ where: { storeId: null } }),
      prisma.menuItem.count({ where: { storeId: null } }),
      prisma.table.count({ where: { storeId: null } }),
      prisma.order.count({ where: { storeId: null } }),
      prisma.store.findMany({
        where: {
          isActive: true,
          admins: { none: { role: 'admin' } },
        },
        select: { id: true, name: true, slug: true },
      }),
      prisma.table.findMany({
        where: {
          status: 'occupied',
          store: {
            orders: {
              none: { status: { notIn: ['completed', 'cancelled'] } },
            },
          },
        },
        select: { id: true, tableNo: true, store: { select: { name: true } } },
      }),
      prisma.orderItem.count({
        where: {
          OR: [{ orderId: '' }, { menuItemId: '' }],
        },
      }),
    ]);

    const srv = serverRows[0] || {};
    const startedAt = srv.started_at ? new Date(srv.started_at) : null;
    const uptimeSeconds = startedAt
      ? Math.max(0, Math.floor((Date.now() - startedAt.getTime()) / 1000))
      : null;

    const maxConnections = Number(maxConnRows[0]?.max_conn || 0);
    let totalConnections = 0;
    let activeConnections = 0;
    let idleConnections = 0;
    let waitingLocks = 0;

    for (const row of activityRows) {
      const c = Number(row.count || 0);
      totalConnections += c;
      if (row.state === 'active') activeConnections += c;
      if (row.state === 'idle') idleConnections += c;
      if (row.wait_event_type === 'Lock') waitingLocks += c;
    }

    const utilizationPct =
      maxConnections > 0 ? Math.round((totalConnections / maxConnections) * 1000) / 10 : 0;

    const tableStats = tableStatRows.map((t) => {
      const liveRows = Number(t.live_rows || 0);
      const deadTuples = Number(t.dead_tuples || 0);
      const denom = liveRows + deadTuples;
      const deadRatioPct = denom > 0 ? Math.round((deadTuples / denom) * 1000) / 10 : 0;
      return {
        tableName: t.table_name,
        liveRows,
        deadTuples,
        deadRatioPct,
        totalBytes: Number(t.total_bytes || 0),
        totalPretty: t.total_pretty || '0 bytes',
        indexBytes: Number(t.index_bytes || 0),
        indexPretty: t.index_pretty || '0 bytes',
        lastVacuum: t.last_vacuum,
        lastAutovacuum: t.last_autovacuum,
        lastAnalyze: t.last_analyze,
        lastAutoAnalyze: t.last_autoanalyze,
      };
    });

    const existingTableSet = new Set(schemaTableRows.map((r) => r.table_name));
    const missingTables = REQUIRED_TABLES.filter((t) => !existingTableSet.has(t));
    const totalOrphans =
      orphanNonSuperAdmins + orphanCategories + orphanMenuItems + orphanTables + orphanOrders + unlinkedOrderItems;

    const bloatedTables = tableStats.filter((t) => t.deadTuples > 100 && t.deadRatioPct > 25);
    const maxDeadTuples = tableStats.reduce((m, t) => Math.max(m, t.deadTuples), 0);

    // 5. Build structured checkup report
    const checks = [
      {
        key: 'schema_tables',
        name: 'Core Schema Tables',
        category: 'Schema',
        status: missingTables.length === 0 ? 'pass' : 'fail',
        metric: `${REQUIRED_TABLES.length - missingTables.length}/${REQUIRED_TABLES.length} present`,
        detail:
          missingTables.length === 0
            ? 'All 7 DigiMenu tables exist in public schema.'
            : `Missing tables: ${missingTables.join(', ')}`,
      },
      {
        key: 'ping_latency',
        name: 'Network & Ping Latency',
        category: 'Connectivity',
        status: warmPingMs < 600 ? 'pass' : warmPingMs < 2000 ? 'warn' : 'fail',
        metric: `${warmPingMs} ms warm (${initialPingMs} ms initial)`,
        detail:
          initialPingMs > 1200 && warmPingMs < 600
            ? 'Cold compute wake-up detected on initial ping; warm queries are fast.'
            : warmPingMs < 600
              ? 'Steady round-trip latency within healthy Neon threshold.'
              : 'Elevated latency to Neon PostgreSQL endpoint.',
      },
      {
        key: 'write_probe',
        name: 'Transactional Write & Rollback',
        category: 'Read/Write',
        status: writeProbe.ok ? 'pass' : 'fail',
        metric: `${writeProbe.durationMs} ms`,
        detail: writeProbe.detail,
      },
      {
        key: 'connection_pool',
        name: 'Connection Pool & Lock Waiters',
        category: 'Engine',
        status:
          waitingLocks > 0 || utilizationPct >= 85
            ? 'fail'
            : utilizationPct >= 65
              ? 'warn'
              : 'pass',
        metric: `${totalConnections}/${maxConnections || '?'} conns (${waitingLocks} locks)`,
        detail:
          waitingLocks > 0
            ? `${waitingLocks} query session(s) currently waiting on table/row locks.`
            : `Pool usage ${utilizationPct}% (${activeConnections} active, ${idleConnections} idle).`,
      },
      {
        key: 'flagship_store',
        name: 'Active Flagship Default Store',
        category: 'Tenant Integrity',
        status: flagshipActiveCount > 0 ? 'pass' : 'fail',
        metric: `${flagshipActiveCount} active flagship`,
        detail:
          flagshipActiveCount > 0
            ? 'Default flagship store is present and active.'
            : 'No active default flagship store found.',
        fixAction: flagshipActiveCount === 0 ? 'seed_defaults' : null,
        fixLabel: flagshipActiveCount === 0 ? 'Sync Default Store' : null,
      },
      {
        key: 'orphaned_records',
        name: 'Tenant Store-Isolation Integrity',
        category: 'Tenant Integrity',
        status: totalOrphans === 0 ? 'pass' : 'warn',
        metric: `${totalOrphans} orphan row(s)`,
        detail:
          totalOrphans === 0
            ? 'Every store account, category, menu item, table, and order is linked to a store.'
            : `Orphaned rows — admins:${orphanNonSuperAdmins}, categories:${orphanCategories}, menu:${orphanMenuItems}, tables:${orphanTables}, orders:${orphanOrders}.`,
        fixAction: totalOrphans > 0 ? 'seed_defaults' : null,
        fixLabel: totalOrphans > 0 ? 'Link Orphan Rows' : null,
      },
      {
        key: 'owner_coverage',
        name: 'Active Store Owner Coverage',
        category: 'Tenant Integrity',
        status: activeStoresWithoutOwner.length === 0 ? 'pass' : 'warn',
        metric: `${activeStoresWithoutOwner.length} store(s) unowned`,
        detail:
          activeStoresWithoutOwner.length === 0
            ? 'Every active store has at least one Store Owner (admin) assigned.'
            : `Active store(s) without an admin owner: ${activeStoresWithoutOwner.map((s) => s.name).join(', ')}.`,
      },
      {
        key: 'table_occupancy_sync',
        name: 'Table Occupancy vs Active Orders',
        category: 'Operational',
        status: staleOccupiedTables.length === 0 ? 'pass' : 'warn',
        metric: `${staleOccupiedTables.length} stale table(s)`,
        detail:
          staleOccupiedTables.length === 0
            ? 'All occupied tables match stores with active kitchen/dining orders.'
            : `${staleOccupiedTables.length} occupied table(s) belong to stores with 0 active orders.`,
        fixAction: staleOccupiedTables.length > 0 ? 'reset_tables' : null,
        fixLabel: staleOccupiedTables.length > 0 ? 'Reset Stale Tables' : null,
      },
      {
        key: 'dead_tuple_bloat',
        name: 'Vacuum & Dead Tuple Hygiene',
        category: 'Storage',
        status: bloatedTables.length === 0 ? 'pass' : 'warn',
        metric: `${bloatedTables.length} bloated table(s)`,
        detail:
          bloatedTables.length === 0
            ? `No high-bloat tables (highest dead tuple count: ${maxDeadTuples}).`
            : `High dead-tuple ratio on: ${bloatedTables.map((t) => `${t.tableName} (${t.deadTuples})`).join(', ')}.`,
      },
    ];

    const passed = checks.filter((c) => c.status === 'pass').length;
    const warnings = checks.filter((c) => c.status === 'warn').length;
    const failed = checks.filter((c) => c.status === 'fail').length;
    const overallStatus = failed > 0 ? 'UNHEALTHY' : warnings > 0 ? 'DEGRADED' : 'HEALTHY';

    res.status(200).json({
      success: true,
      data: {
        status: 'connected',
        overallStatus,
        provider: 'postgresql (Neon)',
        latencyMs: warmPingMs,
        initialPingMs,
        warmPingMs,
        totalCheckupMs: Date.now() - checkupStart,
        serverInfo: {
          databaseName: srv.database_name || 'neondb',
          dbUser: srv.db_user || 'unknown',
          pgVersionShort: extractPgShortVersion(srv.pg_version),
          pgVersionFull: srv.pg_version || '',
          sizeBytes: Number(srv.size_bytes || 0),
          sizePretty: srv.size_pretty || '0 bytes',
          startedAt: startedAt ? startedAt.toISOString() : null,
          uptimeSeconds,
        },
        connections: {
          total: totalConnections,
          active: activeConnections,
          idle: idleConnections,
          waitingLocks,
          maxConnections,
          utilizationPct,
        },
        writeProbe,
        summary: {
          passed,
          warnings,
          failed,
          totalChecks: checks.length,
        },
        checks,
        tables: tableStats,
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

// @desc    Enterprise Daily/Weekly/Monthly/All-Time financial analytics (All stores or per-store)
// @route   GET /api/superadmin/db/financials?period=daily|weekly|monthly|all&storeId=all|<id>
exports.getEnterpriseFinancials = async (req, res, next) => {
  try {
    const periodInfo = getPeriodRange(req.query.period || 'monthly');
    const storeIdParam = req.query.storeId && req.query.storeId !== 'all' ? req.query.storeId : null;

    const orderWhere = {};
    if (storeIdParam) orderWhere.storeId = storeIdParam;
    if (periodInfo.start) {
      orderWhere.createdAt = { gte: periodInfo.start, lte: periodInfo.end };
    }

    const prevWhere = periodInfo.prevStart
      ? {
          ...(storeIdParam ? { storeId: storeIdParam } : {}),
          createdAt: { gte: periodInfo.prevStart, lte: periodInfo.prevEnd },
        }
      : null;

    const menuWhere = storeIdParam ? { storeId: storeIdParam } : {};

    const [stores, orders, previousOrders, menuItems] = await Promise.all([
      prisma.store.findMany({
        select: { id: true, name: true, slug: true, isActive: true, plan: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.order.findMany({
        where: orderWhere,
        include: {
          items: {
            include: {
              menuItem: {
                select: {
                  id: true,
                  category: { select: { name: true } },
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prevWhere
        ? prisma.order.findMany({
            where: prevWhere,
            select: { id: true, totalAmount: true, status: true, paymentStatus: true, storeId: true },
          })
        : Promise.resolve([]),
      prisma.menuItem.findMany({
        where: menuWhere,
        include: {
          category: { select: { name: true } },
          store: { select: { name: true } },
        },
      }),
    ]);

    const scopedStores = storeIdParam ? stores.filter((s) => s.id === storeIdParam) : stores;

    const report = buildFinancialReport({
      periodInfo,
      orders,
      previousOrders,
      menuItems,
      stores: scopedStores,
    });

    res.status(200).json({
      success: true,
      data: {
        ...report,
        selectedStoreId: storeIdParam || 'all',
        availableStores: stores,
      },
    });
  } catch (error) {
    next(error);
  }
};
